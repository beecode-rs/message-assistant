# Message Assistant

A macOS menu bar writing assistant with two global shortcuts: check the grammar of the
selected text (structured corrections you can review, edit, and copy), or ask about the
copied or selected text and get a professional, editable answer. Both functions run
through a language model you configure in Settings: add one or more named Anthropic, Ollama, or
Z.ai providers, allow the models you want to use (they appear everywhere as
`provider name/model id`), and pick a default model for each function. Another allowed
model can be chosen in the popup each time you check or ask.

## Development

```sh
pnpm install     # install dependencies
pnpm dev         # run the app in dev mode
pnpm typecheck   # TypeScript checks (node + web)
pnpm lint        # ESLint (errors only); pnpm lint-fix auto-fixes first
pnpm test        # contract yaml + Vitest unit tests
pnpm pack:dir    # build the packaged app into dist/
```

Note: on macOS the app needs the Accessibility (and Automation) permission in System
Settings so it can copy the selected text; the Settings -> Permissions tab walks you
through granting it.

> **Local network access:** when the LLM server lives on your local network (for
> example Ollama at `http://ai-box.lan:11434`), macOS requires the Local Network
> permission. The app probes the local network on every launch so macOS shows the
> permission prompt; allow it when it appears. If it was denied, or LAN requests
> fail after an update (ad-hoc signing gives every build a new identity), enable
> **Message Assistant** under **System Settings -> Privacy & Security -> Local
> Network**, toggling the switch off and on again, then restart the app. On macOS
> 26 and newer `tccutil reset LocalNetwork` no longer works; the System Settings
> toggle is the supported path.
