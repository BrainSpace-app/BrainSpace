# Agent instructions

## Project

Electrobun (Bun main process, system webview) + React + TypeScript + SQLite flashcard app. See `README.md` for layout.

- `pnpm typecheck` and `pnpm test` must pass before you finish a change.
- The tests run in Node (Vitest): modules they import must not import `electrobun/main`.
- Use CSS modules in `css/<Component>.module.css` for new or changed component styles, and reference their named classes in JSX. Do not introduce Tailwind utility strings, `cn(...)`, or class-variant helpers. Use plain conditional class names when needed.
- Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), for example `fix(scheduler): keep the due date`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.

## spec-to-pr workflow

`/spec-to-pr specs/<name>.md` is a Claude Code workflow (`.claude/workflows/spec-to-pr.js`). It implements the spec in its own worktree, has a second agent run typecheck and tests and review the diff, then opens a draft PR on `spec/<name>`. Specs follow `specs/TEMPLATE.md`.

When the user gives a plan as text, write it to `specs/<name>.md` using the template first. From Codex or a terminal, start it with `claude --bg "/spec-to-pr specs/<name>.md"`.
