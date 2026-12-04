# Message Assistant

## Rules

- **Always use the `writing-clean-ts` skill before writing or refactoring any TypeScript code** (services, components, UI, utilities, config, tests: anything in `src/`). Invoke it first and follow its conventions.
- **Use singular names for folders/directories** (e.g., `resource`, not `resources`; `script`, not `scripts`).
- **Always use absolute imports (`#src/...`), never relative imports** (`./` or `../`), for any import within `src/`, including files in the same folder (e.g., `#src/shared/grammar/prompt-default`, not `./prompt-default`). The `#src/*` alias is a Node subpath import defined in `package.json` `imports` (not tsconfig `paths`), so Node, Vite, and TypeScript all resolve it natively.
- **Every delete button must show a confirmation dialog before deleting**: never delete directly on click. Use `ConfirmDialog` (`#src/renderer/src/component/ui/confirm-dialog`) with a destructive-action message ("... This cannot be undone.") and a verb-matching confirm label (e.g., "Remove", "Clear", "Delete").
