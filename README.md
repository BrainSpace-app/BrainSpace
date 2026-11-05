# BrainSpace

Spaced-repetition flashcards for macOS, Windows and Linux, built with [Electrobun](https://electrobun.dev), React,
TypeScript and SQLite. The scheduler is a TypeScript port of Anki's (v3 scheduler, FSRS-6 or SM-2).

## Features

- Nested decks with their own options, study with keyboard shortcuts, tags, search and statistics
- Deck dashboards with a layout you can edit, icons and background images
- A rich text card editor with tables, formulas (MathJax), code (highlight.js) and images
- Import of Anki `.apkg` packages and CSV/TSV, export and database backup
- Print a deck as a PDF study sheet, in four designs
- Dialog mode (macOS): an OpenAI model quizzes you by voice; the API key is set in Settings
- An MCP server for AI assistants such as Claude (off until switched on in Settings)
- A study assistant (its button at the top right, Ask AI on decks and cards) that explains topics, practices with you
  and makes flashcards, using your own Claude Code, see below

## Study assistant

The assistant runs [Claude Code](https://code.claude.com/docs/en/setup) through the Claude Agent SDK
(`@anthropic-ai/claude-agent-sdk`). Install Claude Code yourself and run `claude` once in a terminal to sign in with
your Claude subscription; BrainSpace finds it on `PATH` (or at the path set in Settings › Study assistant), never
installs or updates it, has no sign-in of its own and stores no credentials. `ANTHROPIC_API_KEY` and
`ANTHROPIC_AUTH_TOKEN` are removed from Claude Code's environment, so it always uses the subscription.

- Type `@` in the message box (or use its @ button) to search and attach decks and cards. Choose a result with the arrow keys and Enter; Escape closes the picker. References appear as removable chips.
- Attach images and PDFs with the + button, by pasting, or by dragging them onto the composer. PNG, JPEG, GIF, WebP, and PDF are supported: up to 5 files per message, 5 MiB per image, 20 MiB per PDF, and 20 MiB total. A conversation holds at most 100 PDF pages, and password-protected PDFs are refused. You can send a file with or without a question. Files stay with the saved conversation and are removed when you delete it; files in an unsent draft are removed after 24 hours; originals stay untouched.
- Your messages, attached files, and the decks and cards Claude reads to answer them are sent to Anthropic; your subscription's
  usage limits apply.
- Claude gets only BrainSpace's tools, from an MCP server inside the app (no port, no token): no shell, files, web,
  plugins or settings, in an empty folder of its own (`assistant/` in the data folder). Reading decks and cards and
  adding cards run right away; editing, moving, pausing or deleting cards or decks, changing deck options and
  recording study ratings show a preview first and only happen when you accept it.
- Conversations are stored in the database (`chat_conversations`, `chat_messages`); delete one from its ⋯ menu in
  the Assistant.

Not ported yet: filtered decks, preview mode, the load balancer and FSRS parameter optimisation.

## Development

```sh
pnpm install
pnpm dev        # run the app; the UI hot-reloads, main process changes restart it
pnpm test
pnpm typecheck
pnpm lint       # ESLint (eslint.config.js)
pnpm build      # a development build of the app into out/app/
pnpm dist       # the release build: the app, a .dmg and an update archive into dist/ (unsigned)
pnpm dist:packages      # the release packages from dist/ into dist/release/ (scripts/package.mjs)
pnpm smoke <package>    # start check of a packaged app (scripts/smoke.mjs)
pnpm check:binaries <package>  # only this system's binaries in a package (scripts/check-binaries.mjs)
```

The macOS helpers in `native/` (speech recognition, PDF printing) need the Xcode command line tools. The
unsigned macOS app opens after a right-click › Open the first time.

Data: `pnpm dev` keeps the database and images in `data/` (not in Git), the packaged app in
`~/Library/Application Support/BrainSpace`. `BRAINSPACE_DATA_DIR` overrides both.

## Packages and CI

`pnpm dist` builds with Electrobun for the system and architecture it runs on. `pnpm dist:packages` then makes
the release packages in `dist/release/`:

| System  | Packages |
| ------- | -------- |
| macOS   | `BrainSpace-<version>-macos-<arch>.dmg` (Electrobun's) |
| Windows | `BrainSpace-<version>-win-<arch>-Setup.zip` (Electrobun's installer, a Setup.exe with its payload), `BrainSpace-<version>-win-<arch>.zip` (the app itself, runs from any folder) |
| Linux   | `brainspace_<debian version>_<amd64\|arm64>.deb` (installs to `/opt/BrainSpace`, starts as `brainspace`), `BrainSpace-<version>-linux-<arch>.AppImage` |

Electrobun's stable build in `out/app/` is only a launcher that unpacks the app from an archive on first start
(into `~/.local/share/com.brainspace.app` on Linux); the .deb, the AppImage and the Windows .zip are made from
Electrobun's update archive `dist/stable-<os>-<arch>-BrainSpace.tar.zst`, which holds the whole app. The .deb needs
`dpkg-deb`, the AppImage [appimagetool](https://github.com/AppImage/appimagetool) (`$APPIMAGETOOL` or on the
PATH; `pnpm dist:packages --no-appimage` skips it). The Linux packages use the system's WebKitGTK and GTK
(`libwebkit2gtk-4.1-0`, `libgtk-3-0t64`, `libsoup-3.0-0`, `libayatana-appindicator3-1`), which the .deb depends on.
Electrobun's own Linux installer (`*-Setup.tar.gz`) and the update files are not released: the app has no
`release.baseUrl`, so it does not update itself.

The .deb's version is the SemVer version in Debian's order (`scripts/lib/debian.mjs`): `0.1.0-beta.1` becomes
`0.1.0~beta.1`, which apt treats as older than `0.1.0`. Only versions that keep their SemVer order in dpkg are
accepted: `x.y.z`, or `x.y.z-<prerelease>` with dot-separated numbers (no leading zeros) and the words `alpha`, `beta`
and `rc`. Anything else (`1.0.0-beta-1`, `1.0.0-rc1`, `1.0.0+build.5`) fails `pnpm test` and `pnpm dist:packages` on
every system. On a GitHub release the .deb's file name shows a `.` in place of the `~`, as GitHub renames such characters
in uploads; the version inside the package stays the same.

`pnpm smoke <package>` starts a packaged app (a .deb, .zip, .tar.zst or AppImage, an app folder or the launcher)
with `BRAINSPACE_SMOKE_TEST=1` and an empty `BRAINSPACE_DATA_DIR`: once the window has loaded, the app asks it
whether it rendered without errors, checks that the database was created, writes `smoke-result.json` into the data
folder and quits with exit code 0 or 1 (`src/main/smoke.ts`, `src/renderer/src/smoke.ts`,
`src/renderer/src/smokeCapture.ts`). On Linux it runs under `xvfb-run` when that is installed.
`pnpm check:binaries <package>` checks that a package holds exactly one
Bun (whose `bun:sqlite` is the app's SQLite) and only executables and libraries for its own system and
architecture, and no better-sqlite3 or other Node addon (only the tests use better-sqlite3).

`.github/workflows/ci.yml` runs on pull requests: typecheck, lint (once, on Linux x64), tests, `pnpm dist`, `pnpm dist:packages`, the start
check and the binary check on Linux x64, Windows x64 and macOS arm64. A tag `v<version>` or a manual run does the same on
Linux, Windows and macOS, each on x64 and arm64. A tag (it must match `version` in package.json, which
electrobun.config.ts uses too) also creates a GitHub release with the packages.
pnpm's version is pinned by `packageManager` in package.json; Bun comes with Electrobun (in `~/.hutch`).

## Layout

- `src/shared/scheduler/` - the scheduler, pure TypeScript (Anki's state machine, `fsrs.ts` from fsrs-rs)
- `src/main/` - the main process (Bun): storage (`db.ts`), operations (`service.ts`), the UI's calls
  (`handlers.ts`), menu, MCP server, study assistant (`chat.ts`), import and dialog mode
- `src/renderer/` - the React UI; `bridge.ts` makes `window.api` from the RPC
- `src/shared/` - code for both sides: RPC messages, CSV, card HTML, shortcuts
- `native/` - the macOS helpers in Swift; `scripts/` - the dev server and build hooks; `resources/` - icons
- `tools/eslint/` - lint plugins with TypeScript 6, whose JavaScript API typescript-eslint needs; the app uses TypeScript 7

## License

[AGPL-3.0-or-later](LICENSE): the scheduler is ported from Anki, which is AGPL-licensed.
`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs)
(BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
