# Agent instructions

## Project

Electrobun (Bun main process, system webview) + React + TypeScript + SQLite flashcard app. See `README.md` for layout.

## Skills

Skills for every agent live in `.agents/skills/<name>/SKILL.md`. If your harness does not load skills from there (for
example Claude Code, which looks in `.claude/skills/`), read the matching `SKILL.md` and follow it when a task fits
its description:

- `create-plugin`: scaffold a new plug-in in `plugins/<id>`.
- `issue-to-pr`: turn a GitHub issue (bug or feature request) into a draft pull request.
- `write-spec`: turn a feature idea into `specs/<name>.md`.

- `pnpm typecheck`, `pnpm lint` and `pnpm test` must pass before you finish a change. CI runs all three.
- The tests run in Node (Vitest): modules they import must not import `electrobun/main`.
- Use CSS modules in `css/<Component>.module.css` for new or changed component styles, and reference their named classes in JSX. Do not introduce Tailwind utility strings, `cn(...)`, or class-variant helpers. Use plain conditional class names when needed.
- Build UI from the shadcn components in `src/renderer/src/components/shadcn/` (button, select, dropdown menu, tooltip, alert, spinner, …) so the app looks consistent. Before writing a custom control, check whether a shadcn component covers it. If shadcn has one that is not in the folder yet, add it there: take its source from shadcn/ui, keep the Radix primitive from `radix-ui`, and move its Tailwind classes into a CSS module as the existing ones do. Write a custom component only when shadcn has nothing that fits, and compose it from the shadcn pieces.
- Take colors from the CSS variables in `src/renderer/src/theme.css` (colors, type, controls and panels; `styles.css` imports it). The sync server's sign-in pages use that file too: after changing it or `resources/icon.svg`, update the server's copies (`scripts/update-assets.sh` in github.com/BrainSpace-app/BrainSpace-Server). Do not write hex, `rgb()` or named colors in components. The app has a light and a dark theme, so check a UI change in both.
- Use icons from `lucide-react`, the icon set shadcn uses. Do not draw new SVG icons or add them to `components/Icons.tsx`.
- Do not write comments. This holds for Claude Code and every other agent: add no line, block or doc comments to any file, not even for a workaround or a non-obvious constraint. Use clear names and small functions so the code explains itself, and put the reason for a workaround or a link to an issue in the commit message or pull request instead. Only tool directives the code needs to build, such as `// eslint-disable-next-line` or `// @ts-expect-error`, are allowed.
- Commit often: make a commit after each small, working step (typecheck and tests passing) instead of one large commit at the end. Each commit should hold one logical change.
- Never put yourself in a commit message or pull request. Do not name your model or harness, do not add attribution lines such as `Co-Authored-By: Claude …` or `🤖 Generated with …`, and do not use the 🤖 emoji in commits or pull requests.
- Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), for example `fix(scheduler): keep the due date`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
