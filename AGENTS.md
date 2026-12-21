# Message Assistant

## Rules

- **Always use the `writing-clean-ts` skill before writing or refactoring any TypeScript code** (services, components, UI, utilities, config, tests: anything in `src/`). Invoke it first and follow its conventions.
- **Use singular names for folders/directories** (e.g., `resource`, not `resources`; `script`, not `scripts`).
- **Always use absolute imports (`#src/...`), never relative imports** (`./` or `../`), for any import within `src/`, including files in the same folder (e.g., `#src/shared/grammar/prompt-default`, not `./prompt-default`). The `#src/*` alias is a Node subpath import defined in `package.json` `imports` (not tsconfig `paths`), so Node, Vite, and TypeScript all resolve it natively.
- **Every delete button must show a confirmation dialog before deleting**: never delete directly on click. Use `ConfirmDialog` (`#src/renderer/src/component/ui/confirm-dialog`) with a destructive-action message ("... This cannot be undone.") and a verb-matching confirm label (e.g., "Remove", "Clear", "Delete").

## Verification commands

Run from the repo root; a task is verified only when all of these pass:

- `pnpm typecheck` - tsc over main+preload (node) and renderer (web) configs
- `pnpm lint` - Prettier + ESLint + jsonsort check (run `pnpm lint-fix` first to auto-fix)
- `pnpm test` - Vitest contract tests from `*.contract.yaml` plus colocated `*.test.ts`
- `pnpm build` - electron-vite production build
- `pnpm pack:dir` / `pnpm dist-mac` - packaged builds (unpacked dev app dir / universal dmg)

## Releasing

Releases are tag-driven: `pnpm release-fix` (or `release-feature` / `release-breaking`) bumps `package.json`, commits, tags `v<version>`, and pushes. `.github/workflows/release.yml` then runs the verification commands, builds the macOS and Linux installers, and publishes them to GitHub Releases.

The in-app update check (`constant().update.latestReleaseApiUrl` in `src/main/util/constants.ts`) reads the latest GitHub release, so users only receive a version after that workflow has published it. The updater picks its asset by file extension (`versionUtil.selectUpdateAsset` in `src/shared/version/version-util.ts`), so keep the artifact names in `electron-builder.yml` ending in `.dmg`, `.AppImage`, or `.deb`.
