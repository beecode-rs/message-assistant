# Message Assistant

A macOS menu bar writing assistant with two global shortcuts: check the grammar of the
selected text (structured corrections you can review, edit, and copy), or ask about the
copied or selected text and get a professional, editable answer. Both functions run
through a language model you configure in Settings: add one or more named Anthropic,
Local, Ollama, or Z.ai providers (the Local provider runs models stored on
your own computer, see [Local models](#local-models)), allow the models you want to use
(they appear everywhere as `provider name/model id`), and pick a default model for each
function. Every provider but Anthropic also has a **Thinking** switch: off (the default) asks the
model to answer without thinking first, which is faster; on leaves it to the model's own default
(Z.ai's GLM-5.3 and newer always think, so there it asks for the lightest reasoning instead).
Another allowed model can be chosen in the popup each time you check or ask.

## Download & install

Downloads live on the [GitHub Releases](https://github.com/beecode-rs/message-assistant/releases) page.

**macOS** (Apple Silicon & Intel, one universal build): download `Message-Assistant-<version>-universal.dmg` and drag **Message Assistant** to Applications.

> The release builds are ad-hoc signed and not notarized with an Apple developer
> certificate, so macOS blocks the first launch. That is standard macOS behavior for
> any app that is not notarized; it needs a one-time confirmation that you trust it:
>
> 1. Open **Message Assistant** once; macOS blocks it with a dialog. Dismiss the dialog.
> 2. Go to **System Settings -> Privacy & Security** and scroll down to the Security section.
> 3. Under "'Message Assistant' was blocked from use because it is not notarized", click **Open Anyway** and confirm.

Alternatively, clear the quarantine flag from a Terminal:

```bash
xattr -cr '/Applications/Message Assistant.app'
```

**Linux**: the AppImage runs without installing; the deb package installs system-wide.
The app reads the X11 primary selection, so X11 and XWayland sessions give the best
results.

```bash
chmod +x Message-Assistant-<version>.AppImage
./Message-Assistant-<version>.AppImage

sudo apt install ./message-assistant_<version>_amd64.deb
```

### From source

Requires [Node.js](https://nodejs.org) (22, pinned in `.nvmrc`) and [pnpm](https://pnpm.io)
(pinned via `packageManager`).

```bash
git clone https://github.com/beecode-rs/message-assistant.git
cd message-assistant
pnpm install
pnpm dev
```

### Local models

Next to the cloud and Ollama providers, the app has a **Local** provider that runs
GGUF models on your own computer. It is offered on Macs with Apple Silicon and on x64
Linux computers; on other machines it is not offered.

The engine that runs these models (llama.cpp) ships inside the app, so nothing else has
to be installed. Models are downloaded from Hugging Face and stored in the app's user
data folder (`~/Library/Application Support/Message Assistant/` on macOS, under
`~/.config/` on Linux), in `model/` with one folder per model.

Two models are predefined in **Settings -> General -> Providers**, under the Local
provider: **Gemma 4 12B (QAT 4-bit)** (around 6.5 GB) and **Gemma 4 E4B (QAT 4-bit)**
(around 4.8 GB). Press **Download** next to one to store it on your computer. It is ticked
by itself once it is on disk, so the rest of the app may use it right away.

To add any other GGUF model, paste a Hugging Face link such as
`https://huggingface.co/owner/repo` or `owner/repo` under **Add from Hugging Face**,
press **Check**, pick a size when the repository offers several, and press **Download**.
Only public repositories can be downloaded.

To remove a model, press its **Remove model** button and confirm. The model is deleted
from this computer and stops being available.

A model is loaded the first time it is used, which takes a moment for large models, and
it is unloaded again after the idle time set under **Unload after idle**.

On a Mac the engine runs the model on the GPU. On Linux it is the CPU build of llama.cpp,
so the model runs on the processor and is much slower there: prefer the smaller model, and
raise the response timeout if a request is dropped. The Linux engine needs glibc 2.34 or
newer (Ubuntu 22.04, Debian 12 or later) and the system's OpenMP, C++ and OpenSSL 3
runtime libraries (`libgomp1`, `libstdc++6` and `libssl3` on Debian and Ubuntu).

## Updates

The app checks the latest GitHub release in the background on every launch, and on demand
from **Settings -> About -> Check for updates**. When a newer version exists, the same
section offers the download:

- **macOS**: the dmg is saved to your Downloads folder and opened; drag the app to Applications.
- **Linux AppImage**: the new AppImage replaces the running one in place, then a
  **Restart to finish update** button relaunches the app.
- **Linux deb**: the package is installed through `pkexec` and the same restart button follows.

When none of those applies (for example the AppImage sits in a read-only folder), the
download is saved to your Downloads folder and opened instead.

## Development

```sh
pnpm install     # install dependencies
pnpm dev         # run the app in dev mode
pnpm typecheck   # TypeScript checks (node + web)
pnpm lint        # Prettier + ESLint + jsonsort check; pnpm lint-fix auto-fixes first
pnpm test        # contract yaml + Vitest unit tests
pnpm build       # build main, preload, and renderer into out/
pnpm pack:dir    # unpacked dev build into dist/ (as "Message Assistant (dev)")
pnpm dist-mac    # universal macOS dmg into dist/
pnpm dist-linux  # Linux AppImage + deb into dist/
```

Note: on macOS the app needs the Accessibility (and Automation) permission in System
Settings so it can copy the selected text; the Settings -> Permissions tab walks you
through granting it. Apps that copy the selection by themselves, such as Tmux
Companion, are read from what is already on the clipboard.

> **Local network access:** when the LLM server lives on your local network (for
> example Ollama at `http://ai-box.lan:11434`), macOS requires the Local Network
> permission. The app probes the local network on every launch so macOS shows the
> permission prompt; allow it when it appears. If it was denied, or LAN requests
> fail after an update (ad-hoc signing gives every build a new identity), enable
> **Message Assistant** under **System Settings -> Privacy & Security -> Local
> Network**, toggling the switch off and on again, then restart the app. On macOS
> 26 and newer `tccutil reset LocalNetwork` no longer works; the System Settings
> toggle is the supported path.

## Releasing

Releases are tag-driven; the workflow lives at `.github/workflows/release.yml`. From a
clean `main`:

```bash
pnpm release-fix   # or release-feature / release-breaking
```

That bumps `package.json`, commits, tags `v<version>`, and pushes. GitHub Actions then
runs the quality gate (typecheck, lint, tests), builds the installers (it fails when the
tag does not match the package version), and publishes them to the
[Releases](https://github.com/beecode-rs/message-assistant/releases) page with
auto-generated notes. "Run workflow" in the Actions tab builds everything without
creating a release, which works as a dry run.

| Platform | Artifact | Built by |
| --- | --- | --- |
| macOS | `Message-Assistant-<version>-universal.dmg` | `pnpm dist-mac` |
| Linux | `Message-Assistant-<version>.AppImage`, `message-assistant_<version>_amd64.deb` | `pnpm dist-linux` |

## License

[MIT](LICENSE)
