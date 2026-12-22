# Performance and Energy Analysis: Message Assistant

Scope: battery, CPU and memory behaviour of the macOS menu bar app (Electron) on a laptop.
Method: static reading of `src/` (main, preload, renderer, shared). No profiling was run; every cost estimate below is an informed estimate and should be confirmed with the measurement steps in the last section.

## 1. Executive summary

The app is already quiet at idle. There is no `setInterval` anywhere in `src/`, no periodic polling of mail, clipboard, accessibility or update endpoints, no file watcher, no animated tray icon and no infinite animation that runs while the app is idle. The main energy costs are:

1. A hidden settings `BrowserWindow` (full Chromium renderer plus React tree) that is created at launch and kept alive for the whole session, even when `shouldStartHidden` is true.
2. The local LLM engine (`llama-server` child process with `--n-gpu-layers 99`) that stays resident for `idleUnloadSeconds` (default 60 s) after the last request, and has no sleep/resume or battery awareness.
3. Unthrottled per-chunk work during downloads: update downloads send one IPC message and one React state update per network chunk; local model downloads re-arm a timer and copy an object per chunk.
4. No `powerMonitor` handling at all, so in-flight requests, the idle-unload timer and downloads have no explicit behaviour on suspend/resume.

Animations are small and transient. Replacing them with discrete blinking is not worth it; the better lever is making sure they only run while visible and while the state is genuinely pending (already mostly true).

## 2. Animations

### 2.1 Inventory

| Location | Animation | Property animated | When it runs |
|---|---|---|---|
| `src/renderer/src/component/settings/general-tab-permissions.tsx:197` | Tailwind `animate-pulse` on a 8x8 px status dot | `opacity` (Tailwind v4 `pulse`, 2 s, infinite) | Only while a permission status is `'checking'` (initial state at `general-tab-permissions.tsx:30-33`, until the `permissions:checkMac` call resolves) |
| `src/renderer/src/component/settings/local-download-progress.tsx:34` | `animate-pulse` on the progress fill bar | `opacity` | Only while a local model download is active and `totalBytes` is unknown (`local-download-progress.tsx:30`) |
| `src/renderer/src/component/settings/local-model-source-form.tsx:130` | `animate-spin` on a 12 px `Loader2` icon | `transform: rotate` | While a repository lookup is pending |
| `src/renderer/src/component/settings/provider-model-list.tsx:190` | `animate-spin` on `RefreshCw` | `transform` | While a model list is refreshing |
| `src/renderer/src/component/grammar/grammar-review-page.tsx:688` | `animate-spin` on `Loader2` | `transform` | While a grammar check is running |
| `src/renderer/src/component/ask/answer-page.tsx:330` | `animate-spin` on `Loader2` | `transform` | While an answer is being generated |
| Many buttons, `toggle.tsx:10-12`, `expand-chevron.tsx:8-11` | `transition-colors`, `transition-transform` (150 ms) | color, background, transform | Only on hover/click, finite |

Not present (verified by search over `src/`): no `@keyframes` in `src/renderer/src/style/theme.css`, no `requestAnimationFrame`, no canvas, no `setInterval`, no tray icon frame cycling. The tray uses one static image created once (`src/main/lib/tray.ts:17`, `tray.ts:40-42`) and only rebuilds its context menu when settings change (`src/main/lib/tray.ts:28-33`, called from `src/main/controller/ipc-controller.ts:300-304`).

### 2.2 Cost estimate

- `opacity` and `transform` animations are compositor-friendly: Chromium can run them on the compositor without main-thread style/layout/paint per frame. They still make the compositor produce frames (up to display refresh rate, 60 or 120 Hz on ProMotion) and keep the GPU process awake while visible. On a tiny element this is cheap, but it is not zero: an always-on 60 Hz animation prevents the GPU and renderer from going fully idle.
- All animations here are bound to a pending state that ends on its own (IPC call resolves, request finishes). None of them runs at idle.
- When a window is hidden or fully occluded, Chromium stops producing frames for it (occlusion detection on macOS plus `backgroundThrottling`, which is left at its default `true`: no window sets `backgroundThrottling` in `main-window-life-cycle.ts:56-70`, `ask-window-life-cycle.ts:86-101`, `grammar-window-life-cycle.ts:67-82`).

The one theoretical risk: the permission dot stays `'checking'` forever if `permissions:checkMac` never resolves. That call spawns `osascript` (`src/main/lib/selection.ts:150-162`) with no timeout. If `osascript` hangs (for example waiting on a TCC prompt), the dot keeps pulsing while the Permissions tab is open.

### 2.3 Pulsing vs discrete blinking

| Option | Frame production | Verdict |
|---|---|---|
| Current: CSS `animation: pulse 2s infinite` on `opacity` | Compositor ticks every vsync while visible; no main-thread paint | Fine for short pending states |
| CSS `steps(2)` blinking | Chromium still ticks the animation every frame to evaluate the step function; output changes only at step boundaries, so damage is lower but wakeups are similar | Little or no saving |
| JS class toggle on a shared 500 to 1000 ms timer | 1 to 2 style recalcs and small paints per second, no per-vsync ticks; but adds JS timer wakeups and main-thread work | Saves compositor ticks, adds main-thread wakeups; net gain only for long-lived indicators |
| Finite animation (`animation-iteration-count: 3`) or static indicator | Zero after it ends | Best when the pending state can be long |
| Non-composited properties (`border-color`, `box-shadow`, `background-color`) animated continuously | Main-thread paint every frame (CPU raster) | Avoid; not used here for infinite animations |

Recommendation: do not convert to blinking. Pending states in this app last from milliseconds to tens of seconds, the animated elements are tiny, and they already use composited properties. Instead, guard against the only unbounded case (permission probe without timeout) and optionally honour `prefers-reduced-motion` (Tailwind `motion-safe:animate-pulse`), which macOS users can enable system-wide. Functionality is fully preserved.

## 3. Other CPU and memory hot spots

### 3.1 Hidden settings window kept alive (largest steady-state memory cost)

- `src/main/app-boot/init/main-window-life-cycle.ts:37-45`: the main (settings) window is always built at startup; it is only not shown when `shouldStartHidden` is true (default `true`, `src/main/util/constants.ts:51`). The renderer loads the full React app (`main-window-life-cycle.ts:94`, `src/renderer/src/app.tsx:17-26` loads settings and local models immediately).
- `main-window-life-cycle.ts:72-83`: closing the window either hides it (`shouldCloseToTray`) or quits; it is never destroyed while the app runs.
- Cost: one renderer process plus its share of the GPU process, typically on the order of 50 to 120 MB RSS for a React settings UI (estimate, measure with `app.getAppMetrics()`). Near-zero CPU while hidden thanks to background throttling, but it still receives every broadcast IPC (`sendToEachWindow`, `ipc-controller.ts:119-124`) and re-renders its stores for each one.
- The tray depends on this window object: `src/main/lib/tray.ts:15-23` stores it and calls `show()` on click; `tray-life-cycle.ts:15-19` requires it at creation.

The Ask and Grammar windows are already lazy (`ask-window-life-cycle.ts:27-31`, `grammar-window-life-cycle.ts:26-30`) and are destroyed on close (`ask-window-life-cycle.ts:103-105`, Escape calls `window.close()` at `answer-page.tsx:52-56`). Good.

### 3.2 Local LLM engine residency

- `src/main/lib/llama-cpp/llama-cpp-server.ts:243-263`: `llama-server` is spawned with `--n-gpu-layers 99` and `--ctx-size` (default 8192, `src/shared/llm/llm-defaults.ts:15`). Model weights plus KV cache stay in unified memory (GPU) while the process lives.
- `src/main/business/service/local-engine-service.ts:232-244`: after the last request an idle timer of `idleUnloadSeconds` (default 60 s, `llm-defaults.ts:9`, max 3600 s at `llm-defaults.ts:11`) stops the server. The timer is `unref()`ed.
- `llama-cpp-server.ts:184-199` with `constants.ts:76`: health polling every 250 ms during model load, bounded by `engineReadyTimeoutMs` 180 s (`constants.ts:73`). Bounded and only during load; fine.
- `llama-cpp-server.ts:175-182`: every stdout/stderr chunk from `llama-server` is decoded, `replaceAll` redacted and formatted into a template string before `logger().debug(...)` is called. The logger level is INFO (`constants.ts:93`, `src/main/util/logger.ts:6-11`), so the string work is wasted. Small CPU cost per chunk during inference.
- `local-engine-service.ts:556-578`: model verification after download loads the model fully and then stops it (`finally` at 573-575). Correct, but it is a one-off full load.

Impact: when a user sets a long idle unload (for example 3600 s), the model stays in GPU memory for an hour, including across lid-close (see section 4).

### 3.3 Update download: per-chunk IPC and re-render (unthrottled)

- `src/main/business/service/update-service.ts:505-518`: `readable.on('data')` calls `_addReceivedBytes` for every chunk.
- `update-service.ts:155-162` and `329-334`: each call creates a new status object and invokes all listeners synchronously.
- `src/main/controller/ipc-controller.ts:309-312`: each listener call sends `update:downloadChanged` to the main window.
- `src/renderer/src/store/update.ts:96-99`: each message triggers a Zustand `set`, re-rendering the About page.
- For a release asset of roughly 100 to 200 MB with 16 to 64 KB chunks this is several thousand IPC messages and React renders over the download, versus the local model path which throttles to one emit per 500 ms (`local-model-service.ts:469-472`, `constants.ts:72`).

### 3.4 Local model download: per-chunk timer re-arm and object copy

- `src/main/business/service/local-model-service.ts:461-473`: per chunk it calls `_armIdleTimer` (`clearTimeout` plus `setTimeout` plus `unref`, `local-model-service.ts:213-220`) and spreads `this._activeJob` into a new object (`local-model-service.ts:468`).
- Model files are multiple GB, so this is hundreds of thousands of timer re-arms and object allocations per download. IPC is already throttled (500 ms), so the cost is main-process CPU and GC pressure only. Moderate during downloads, zero otherwise.

### 3.5 Permission probe on every window focus

- `src/renderer/src/component/settings/general-tab-permissions.tsx:39-60`: while the Permissions tab is mounted, every `focus` and every `visibilitychange` to visible calls `checkPermissions()`. Focus and visibility often fire together, so one return to the window can trigger two checks.
- Each check goes to `permission-service.ts:15-19` -> `selection.ts:138-148` -> `_probeAutomation` which spawns `osascript` (`selection.ts:241-255`, `selection.ts:150-162`). Spawning `osascript` plus the AppleScript runtime costs roughly 50 to 150 ms of CPU each (estimate).
- No timeout on `execFile` (`selection.ts:152`). Bounded by user interaction, so Low impact, but the double fire is easy to fix.

### 3.6 Selection grab (on demand, fine)

- `src/main/lib/selection.ts:20-42`: one `osascript` per shortcut press, polling the pasteboard every 10 ms for up to 1000 ms inside AppleScript (`constants.ts:120-121`). Runs only on user action, bounded to 1 s. No change needed.

### 3.7 IPC broadcast and listener hygiene

- `ipc-controller.ts:119-124` broadcasts grammar, ask, local engine, local model and settings events to all three windows, including windows that do not use them (for example `local:downloadChanged` to Ask and Grammar windows). Low volume except during downloads (throttled to 500 ms). Low impact.
- Listener cleanup looks correct: preload returns unsubscribe functions (`src/preload/_channel-subscriber.ts:27-36`), main window listeners are removed in `teardownFns` (`ipc-controller.ts:314+`), window lifecycles remove their status listeners (`ask-window-life-cycle.ts:44-48`, `grammar-window-life-cycle.ts:43-47`), `useTheme` removes its media listener (`src/renderer/src/lib/use-theme.ts:39-43`). The `EventEmitter` max listeners is raised to 50 in `local-engine-service.ts:56`; listener count stays small in practice.
- `src/renderer/src/store/update.ts:80-87`: `init()` is guarded by a module-level flag (`unsubscribeFromChanges !== null`), so remounting the About page does not add duplicate IPC listeners. No leak.
- Minor: `answer-page.tsx:425-427` and `grammar-review-page.tsx:784-786` start a `setTimeout` after copy without clearing it on unmount. Harmless (one short timer), mentioned for completeness.

### 3.8 Unbounded collections

No unbounded history, cache or log arrays were found. Queues are bounded by user action (`local-model-service.ts:255-260`, `639-651`). `_noInFlightRequestWaiters` is drained on each request end (`local-engine-service.ts:220-230`). The stderr tail in `update-service.ts:27` is capped at 2048 chars.

### 3.9 Network

- Update check runs once at startup (`src/main/app-boot/init/update-check-life-cycle.ts:11-19`) and on demand; no periodic polling.
- LLM requests use `AbortSignal.timeout(timeoutMs)` (`src/main/lib/llm/llm-http.ts:95-102`, default 30 s at `llm-defaults.ts:3`). No retry loops.
- Hugging Face metadata requests time out at 30 s (`hugging-face-hub.ts:107`, `constants.ts:80`); the weight download has no overall timeout but has a 30 s stall detector (`local-model-service.ts:213-220`, `constants.ts:71`).

## 4. Sleep, resume and power source

Finding: there is no use of `powerMonitor` anywhere in `src/` (searched for `powerMonitor`, `suspend`, `resume`, `on-battery`, `lock-screen`). The app does not adapt to battery vs AC.

What happens today, derived from the code:

| Component | On sleep | On wake | Issue |
|---|---|---|---|
| `llama-server` child process (`llama-cpp-server.ts:266-302`) | Process is frozen with the system; weights stay in memory | Resumes; idle timer continues | Model can stay resident across a long sleep. Whether the `unref()`ed idle timer (`local-engine-service.ts:239-243`) counts sleep time depends on the libuv monotonic clock; if it does not, the full idle period restarts after wake. Needs empirical check. |
| In-flight LLM request (`llm-http.ts:81-86`) | Socket frozen | `AbortSignal.timeout` may fire immediately or the remote socket is dead; user sees "did not respond within N seconds" or the "Could not reach" message | Acceptable but not explicit. For a local request that times out, `local-engine-service.ts:518-530` stops the engine. |
| Local model download (`local-model-service.ts:769-791`) | Stream frozen | TCP connection is usually dead after a long sleep; the 30 s stall timer (`local-model-service.ts:213-220`) aborts the job and it ends in `error` state (`local-model-service.ts:324-340`) | No automatic resume, although resume via `.part` file is already implemented (`local-model-service.ts:561-584`). User must press download again. |
| Update download (`update-service.ts:164-200`) | Stream frozen | No stall detector: `fetch(asset.url)` has no signal or timeout (`update-service.ts:177`) | Can hang until the OS eventually resets the socket; the About page stays in "downloading". |
| Global shortcuts (`src/main/lib/shortcuts.ts`) | Unaffected | Unaffected | None observed in code. |
| Timer bursts | None: no intervals exist, so there is no catch-up burst | | Good. |

## 5. Proposals (prioritised)

Effort: S = under 1 hour, M = half a day, L = 1 to 2 days.

### High impact

**H1. Stop the local engine on suspend and on lock (optionally on battery with a shorter idle).** Effort S to M.
- Files: `src/main/business/service/local-engine-service.ts:103-108` (`stop()` exists), `local-engine-service.ts:232-244` (idle timer), new lifecycle or `src/main/app-boot/init/local-engine-life-cycle.ts:12-19`.
- Current: `llama-server` stays resident (GPU memory, wired pages) for up to `idleUnloadSeconds` regardless of sleep or power source.
- Proposed: subscribe to `powerMonitor.on('suspend')` and `'lock-screen'`; if no request is active, call `localEngineServiceSingleton().stop()`. On `'on-battery'`, use `min(idleUnloadSeconds, 30)` when arming the timer (or a user setting "Unload faster on battery").
- Savings: frees several GB of unified memory during sleep, reduces swap pressure and wake cost; on battery shortens the period where the GPU memory stays committed.
- Functionality: preserved; the next request reloads the model (a cold start of a few seconds, which already happens after idle unload). Trade-off: first request after wake is slower. Skip stop while `_activeRequestCount > 0`.

**H2. Lazy settings window: do not create the hidden main window at launch; destroy it on close.** Effort M.
- Files: `src/main/app-boot/init/main-window-life-cycle.ts:37-45` and `72-83`, `src/main/lib/tray.ts:15-23` and `44-54`, `src/main/app-boot/init/tray-life-cycle.ts:14-21`, `src/main/index.ts:26-28`, `ipc-controller.ts:116-118`.
- Current: renderer process for settings lives for the whole session even when never opened.
- Proposed: follow the Ask/Grammar pattern (`ask-window-life-cycle.ts:27-31`): build on first `show()`, let `close` destroy it when `shouldCloseToTray` is true (the app keeps running through the tray), and make the tray call `mainWindowLifeCycle.show()` instead of holding a `BrowserWindow` reference. `send()` already tolerates a null window (`ipc-controller.ts:116-118`). Keep `app.on('window-all-closed')` from quitting in packaged mode (already the case, `index.ts:36-40`).
- Savings: estimated 50 to 120 MB RSS and one fewer renderer process at idle (measure).
- Functionality: preserved. Trade-off: opening Settings takes a few hundred ms longer the first time (renderer cold start). Update-check status is held in the main process (`update-service.ts:70-77`) and fetched on mount (`store/update.ts:89-91`), so nothing is lost.

### Medium impact

**M1. Throttle update download progress.** Effort S.
- Files: `src/main/business/service/update-service.ts:155-162`, `505-518`.
- Current: one listener call, one IPC message and one React render per chunk.
- Proposed: accumulate bytes on every chunk but notify listeners at most every 250 to 500 ms (reuse `constant().localLlm.downloadProgressIntervalMs` or a new `update.progressIntervalMs`), plus always emit on state changes.
- Savings: thousands of IPC messages and renders reduced to a few hundred per download.
- Functionality: preserved; progress bar updates 2 to 4 times per second.

**M2. Cheap stall detection in local model download.** Effort S.
- Files: `src/main/business/service/local-model-service.ts:213-220`, `461-473`.
- Current: `clearTimeout` plus `setTimeout` per chunk and object spread per chunk.
- Proposed: store `lastChunkAt = Date.now()` and mutate a byte counter; run one repeating check every 5 s (only while a job is active, cleared in `_runJob` `finally` at `local-model-service.ts:633-636`) that aborts if `Date.now() - lastChunkAt > downloadIdleTimeoutMs`.
- Savings: removes hundreds of thousands of timer operations and allocations during multi-GB downloads.
- Functionality: preserved (same 30 s stall threshold, detection granularity of 5 s).

**M3. Add a timeout and stall detection to the update download.** Effort S.
- File: `src/main/business/service/update-service.ts:177`.
- Current: `fetch(asset.url)` without a signal; after sleep it can hang indefinitely.
- Proposed: pass an `AbortController` signal aborted by the same stall detector pattern as M2, and abort on `powerMonitor` `suspend`.
- Savings: no stuck sockets after wake; clear error the user can retry.
- Functionality: preserved; failures become explicit.

**M4. Resume handling for local model downloads.** Effort M.
- Files: `local-model-service.ts:324-340`, `561-584`, `626-651`.
- Current: after sleep the stall timer turns the job into `error`.
- Proposed: on `powerMonitor` `suspend`, abort the active job with a distinct "paused" reason; on `resume`, wait for connectivity (a single `net.isOnline()` check, or a short delayed retry, not a poll loop) and re-enqueue it. The existing `.part` resume logic handles the byte range.
- Savings: avoids a burst of failing requests and redundant re-downloads; better UX.
- Functionality: improved; trade-off is extra code paths to test.

### Low impact

**L1. Skip redacting llama-server output when debug logging is off.** Effort S.
- File: `src/main/lib/llama-cpp/llama-cpp-server.ts:175-182`.
- Proposed: return early if the logger level is above DEBUG, or do not attach `data` listeners at all and use `stdio: 'ignore'` in production (keep `'pipe'` in dev). Note that pipes must still be drained if attached.
- Savings: small CPU during inference. Functionality preserved (logs are invisible at INFO today).

**L2. Debounce the permission probe and add a timeout.** Effort S.
- Files: `src/renderer/src/component/settings/general-tab-permissions.tsx:39-60`, `src/main/lib/selection.ts:150-162`.
- Proposed: coalesce `focus` and `visibilitychange` into one check (ignore a second trigger within about 1 s, and skip if a check is in flight); add `timeout` to `execFile` (for example 5 s) so the dot cannot pulse forever.
- Savings: halves `osascript` spawns on window focus; removes the only unbounded animation case.
- Functionality: preserved.

**L3. Honour reduced motion.** Effort S.
- Files: `general-tab-permissions.tsx:197`, `local-download-progress.tsx:34`, spinner call sites listed in 2.1.
- Proposed: `motion-safe:animate-pulse` / `motion-safe:animate-spin`.
- Savings: zero frame production for users with Reduce Motion on. Functionality preserved (static indicator).

**L4. Send window-specific events only to the windows that use them.** Effort S.
- File: `ipc-controller.ts:275-298`.
- Proposed: send `local:*` only to the main window; `ask:status` only to main and Ask; `grammar:status` only to main and Grammar (verify renderer usage first).
- Savings: minor IPC and render work during downloads. Functionality preserved if renderer usage is verified.

**L5. Clear copy-feedback timers on unmount.** Effort S. `answer-page.tsx:425-427`, `grammar-review-page.tsx:784-786`. Hygiene only.

## 6. Proposed power-event handling

```plantuml
@startuml
title Proposed powerMonitor handling
participant "powerMonitor" as PM
participant "PowerLifeCycle (new)" as PL
participant "LocalEngineService" as LE
participant "LocalModelService" as LM
participant "UpdateService" as US

PM -> PL : suspend / lock-screen
PL -> LE : stop() if no active request
PL -> LM : pause active download (abort, reason=paused)
PL -> US : abort update download
PM -> PL : resume / unlock-screen
PL -> LM : re-enqueue paused download (uses .part resume)
PM -> PL : on-battery
PL -> LE : use shorter idle unload
PM -> PL : on-ac
PL -> LE : use configured idle unload
@enduml
```

## 7. Phased implementation plan

1. Phase 1 (quick wins, about 1 day): M1, M2, M3, L1, L2. Pure internal changes, no UX change, easy to unit test with the existing service test files (`update-service`, `local-model-service.test.ts`, `llama-cpp-server.test.ts`).
2. Phase 2 (power awareness, about 1 day): add a `PowerLifeCycle` registered in `src/main/app-boot/electron-app.ts:36-43`, implementing H1 and the abort parts of M3/M4. Unregister listeners in `_destroyFn`.
3. Phase 3 (memory, about 1 day): H2 lazy settings window, then M4 automatic resume, L3, L4, L5.

## 8. How to measure before and after

- Activity Monitor: Energy tab, "Energy Impact" and "12 hr Power" for Message Assistant, its Helper (Renderer) and Helper (GPU) processes, and `llama-server`. Compare idle after launch with `shouldStartHidden` on, and 2 minutes after one local request.
- `sudo powermetrics --samplers tasks,gpu_power -i 1000 -n 60`: look at wakeups per second and CPU ms/s for the app processes at idle, during a model download, and during an update download.
- `app.getAppMetrics()`: log `type`, `cpu.percentCPUUsage`, `cpu.idleWakeupsPerSecond`, `memory.workingSetSize` per process (temporary dev-only log in the main process, once per minute while measuring). Expect one fewer Renderer process after H2.
- DevTools Performance panel (settings window): record during an update download to count `update:downloadChanged` driven renders before and after M1; record the permissions tab to confirm no frames are produced after the check completes.
- Sleep test: start a local request or download, close the lid for 5 minutes, reopen, and check the log for stall/timeout messages, the `llama-server` process list (`pgrep -fl llama-server`) and memory pressure in Activity Monitor.
- Optional: `log stream --predicate 'process == "Message Assistant"'` around sleep/wake to confirm `powerMonitor` handlers fire once.
