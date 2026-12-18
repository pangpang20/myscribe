# Repository Guidelines

## Project Structure & Module Organization

MyScribe is a local-first Chrome MV3 extension using WXT, Vue 3, and TypeScript. `src/entrypoints/` contains extension pages (`background.ts`, `recorder.content.ts`, `popup/`, `sidepanel/`, `library/`, `editor/`, `export/`). `src/capture/` records browser actions; `src/core/` holds types, text/AST rules, redaction, and geometry; `src/storage/` wraps IndexedDB, blobs, versions, and backups; `src/render/` bakes screenshots and annotations; `src/export/` implements HTML/DOCX/Markdown/PDF pipelines; `src/editor/` and `src/ui/` hold editor state and shared Vue components. Icons are in `public/icon/`. `dist/` is generated and ignored. Put design notes in `docs/` and session records in `agent_doc/sessions/`.

## Build, Test, and Development Commands

Use Node/npm and Git Bash.

- `npm install`: install dependencies and generate WXT types.
- `npm run dev`: start the WXT development build.
- `npm run build`: build into `dist/`; load that directory via `chrome://extensions/`.
- `npm run zip`: create a release zip.
- `npm run compile`: run WXT preparation and TypeScript checks.
- `npm test` / `npm run test:watch`: run Vitest once or in watch mode.
- `npm run test:e2e`: run Playwright against a real extension context.

## Coding Style & Naming Conventions

Follow existing code: 2-space indentation, single quotes, semicolons, strict TypeScript, and focused modules with explicit exported types. Vue SFCs use PascalCase (`StepCard.vue`); modules use camelCase (`markdownZip.ts`, `useEditor.ts`); tests use `*.test.ts`. Import local sources through `@/` or `~/`. No formatter is configured; run `npm run compile` before committing.

## Testing Guidelines

Vitest units live in `tests/unit/`; Playwright flows live in `tests/e2e/`, with `helpers.ts` and `tests/fixtures/`. Add or update tests for every behavior change, especially redaction, storage, editing, and exports. Use descriptive `describe`/`it` names. Run `npm test && npm run compile`; add `npm run test:e2e` for UI, capture, storage, or export changes. No coverage threshold is enforced.

## Commit & Pull Request Guidelines

History uses Conventional Commits with concise Chinese subjects and scopes: `feat(capture/export): ...`, `fix(storage): ...`, `docs(readme): ...`, `test(e2e): ...`, `chore: ...`. Keep each commit to one logical change. PRs should describe user-visible behavior, implementation notes, linked issues, and exact test commands/results; include screenshots for UI changes. Never commit generated output, dependencies, test results, or browser profiles.

## Security & Configuration Tips

MyScribe is local-only: no accounts, cloud APIs, or telemetry. Never log passwords or sensitive values; preserve redaction and escaping rules. Treat IndexedDB data and exports as user data; justify new manifest permissions. Agents should inspect `git status`, pull `origin/main`, preserve unrelated edits, and summarize outcomes under `agent_doc/sessions/YYYY-MM-DD-topic.md`.
