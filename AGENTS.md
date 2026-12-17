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
- Keep comments rare. Use clear names and small functions so the code explains itself. Write a comment only for a reason the code cannot show, such as a workaround, a non-obvious constraint, or a link to an issue. Do not add comments that restate the code, narrate steps, or describe the change you just made.
- Commit often: make a commit after each small, working step (typecheck and tests passing) instead of one large commit at the end. Each commit should hold one logical change.
- Never put yourself in a commit message or pull request. Do not add attribution lines such as `Co-Authored-By: Claude …` or `🤖 Generated with …`, and do not use the 🤖 emoji in commits or pull requests.
- Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), for example `fix(scheduler): keep the due date`. Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.

## Rules and what enforces them

| Rule | Enforced by |
| --- | --- |
| Typecheck, lint and tests pass | CI (`ci.yml`) |
| No new comments, except tool directives | `node scripts/check-agent-rules.mjs` (CI: Agent rules) |
| No attribution in commits or pull requests | `.claude/settings.json` (`"attribution": false`) |
| Pull request titles follow Conventional Commits | CI: PR title |
| Text in `theme.css` reaches 4.5:1 in both themes, and a plug-in theme can set both colors of a text pair | `src/main/__tests__/themeContrast.test.ts`: add a new text or surface color to its `TEXT_PAIRS` |

When an agent is corrected for a rule that nothing here enforces, add a check for it in the same change.
