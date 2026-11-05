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
`ANTHROPIC_AUTH_TOKEN`, provider routing overrides, and parent Claude Code session variables are removed from the child environment so it uses the subscription.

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

See [CONTRIBUTING.md](CONTRIBUTING.md) to take part.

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
A pull request that only changes documentation skips the build, and the job `Check` reports the result in every case.
pnpm's version is pinned by `packageManager` in package.json; Bun comes with Electrobun (in `~/.hutch`).

## Layout

- `src/shared/scheduler/` - the algorithm, pure TypeScript with no Electrobun dependency
  - `fsrs.ts` - FSRS-6 memory model (stability, difficulty, forgetting curve), ported from fsrs-rs v6.6.2
  - `types.ts`, `steps.ts`, `fuzz.ts`, `learning.ts`, `review.ts`, `relearning.ts` - Anki's card state machine
    (new -> learning -> review -> relearning), ported from `rslib/src/scheduler/states/`
  - `index.ts` - `nextStates(state, ctx)` returns the next state for each answer button
- `src/main/` - the main process (Bun); `index.ts` opens the window and connects it through RPC
  - `study.ts` - deck options, study-day handling, fuzz seed, and due dates (the glue Anki keeps in `scheduler/answering/`)
  - `db.ts` - SQLite storage (through `sqlite.ts`: Bun's built-in SQLite in the app, better-sqlite3 in the tests) (`decks`, `cards`, and `revlog` for every answer), with schema migrations
  - `service.ts` - the app's operations (decks, cards, studying, undo, stats, import/export), no Electrobun dependency
  - `handlers.ts` - what the UI can call, by channel, plus the native file dialogs
  - `menu.ts` - the application menu (macOS and Windows; Linux has none, everything is in the window too)
  - `chat.ts`, `chatFiles.ts` - the study assistant and its saved image/PDF attachments
  - `mcp.ts` - the MCP server for AI assistants (tools in `src/shared/mcpTools.ts`)
  - `media.ts` - the image folder, which `mediaServer.ts` serves to the UI on `127.0.0.1` with a secret token
  - `apkg.ts` - Anki package import (note fields and their images)
  - `stats.ts` - statistics
- `src/shared/csv.ts` - CSV/TSV import and export
- `src/shared/rpc.ts`, `wire.ts` - the messages between the main process and the window (bytes as base64)
- `src/renderer/` - React UI; `bridge.ts` makes `window.api` from the RPC
  - `views/` - the pages: deck dashboards, Study, Settings
  - `components/` - dialogs (add cards, edit card, deck options), the sidebar, dashboard sections, and
    `ui.tsx` with small shared controls (icon button, segmented control, color swatches, name field, dialog buttons)
  - `hooks.ts` (`useRun` shows errors as a toast, `useLoad` fetches data), `data.ts` (import, export, backup),
    `settings.ts` (settings stored in the database), `decks.ts` (deck tree helpers), `images.ts`
- `eslint.config.js` - the linter: typescript-eslint with type information, and the rules of hooks for the UI.
  Its plugins are in the workspace package `tools/eslint/` with their own TypeScript 6: typescript-eslint needs
  TypeScript's JavaScript API, which TypeScript 7 (the project's `tsc`) no longer has
- `electrobun.config.ts`, `vite.config.ts` - the app's build; `scripts/` - the dev server and build hooks (app icon, native helpers, Info.plist and the About window's `resources/Credits.html`), and the packages, start check and binary check (see Packages and CI)
- `resources/BrainSpace.icon` - the macOS icon (Icon Composer), with its own colors for the dark icon style; `icon.png` and `icon.svg` for the other systems and builds without Xcode, `icon-256.png` for Windows (its .ico takes at most 256 px)
- `native/` - the macOS helpers in Swift: speech recognition and PDF printing, built by `native/build.mjs`

## How it works

Decks with per-deck options (daily limits, learning steps, FSRS or SM-2, desired retention), study with
keyboard shortcuts (space, 1-4, Z to undo), add/edit/delete/suspend/reset cards, tags, search, statistics,
CSV/TSV import and export (there is no save dialog in Electrobun: exports ask for a folder, save there under a
free name and show the file), Anki `.apkg` import (including images, the learning progress and the review history; large packages show a progress bar), and database backup.

"Print as PDF…" (in a deck's ⋯ menu, its right-click menu, or File › ⌘P) saves the deck with its subdecks as a
study sheet: a cover page with the topics, then every card with its answer below it or, to test yourself, the
answers at the end of each topic. The sheet is the app's own page, saved with its styles; images are scaled down to
print size and put into the page first (`src/renderer/src/components/PrintDialog.tsx`, `print.css`). Electrobun
cannot print by itself, so no PDF library is involved: on macOS a small Swift program (`native/pdf/`) prints the
page with WebKit into an A4 PDF and adds the footer with the page numbers; on Windows and Linux a Chromium browser
does it headless (Edge, which every Windows has, or Chrome, Chromium, Edge or Brave on Linux;
`BRAINSPACE_CHROMIUM=/path/to/browser` names another), with the footer from the page's `@page` rule. Where there
is none, the page opens in the default browser to be printed there. A progress bar shows the steps, as when
importing a package.

A bar at the top shows where you are (All decks › … › deck) and has back and forward (⌘[ ⌘]) and a button to hide the sidebar (⌘\\). The sidebar's edge can be dragged to change its width. The sidebar is a deck navigator: search (⌘K) finds decks and cards, decks fold open, + adds a deck, and
dragging a deck onto another nests it (onto "All decks" makes it top-level). The All decks page starts with the decks studied last (the deck studying was started in, so a parent deck stands
for its subdecks), to jump back in. Each deck opens a dashboard with
its progress, today's counts, statistics, subdecks and cards, plus buttons to study and add cards. A deck can
have a description, an emoji icon and a background image for its dashboard (click the deck's icon); photos are scaled down to 2600 pixels wide when chosen. Dashboard sections (today,
progress, activity heatmap, subdecks, statistics, cards) can be folded. The pencil button (or ⋯ › Edit dashboard)
starts an edit mode: blocks sit on a grid of four columns, are dragged into place and set to ¼, ½, ¾ or full width,
taken off and added back, and text blocks (written with the card editor) and image blocks can be placed anywhere.
The description is the "About" block. A deck edited this way keeps its own layout (stored with the deck); the
others, and All decks, use the default one. The activity
heatmap shows a year of study days with the daily average, share of days learned and streaks; answer times are
recorded from this version on. Importing an Anki package again gives cards that were imported before, and never studied here, their Anki progress. Settings has the theme,
a background tint, the accent color, the layout (sidebar side and width, content width, subdecks as tiles or a
list, density), and import, export and backup.

Decks nest to any depth, e.g. degree › semester › subject. Studying, browsing, counting or exporting a deck
includes its subdecks. As in Anki, a full deck name is written `Parent::Child`: import and export
use it, and typing `Semester 1::Math` as a new deck name creates both levels. Databases from before subdecks
existed are upgraded: deck names containing `::` (from earlier Anki imports) become real subdecks.

The dialog mode ("Talk" on a deck, ⇧⌘D) quizzes you by voice: an OpenAI model (default `gpt-5.4-nano`) words
each due card as a spoken question, a voice reads it (OpenAI's `gpt-4o-mini-tts` by default; or the macOS system
voice through `say`, which can be a Siri voice; or the plain macOS voices), macOS speech recognition listens to your answer, and
the model grades it, says what was missing, and the card is scheduled with that grade (which the buttons can change).
The model sees the session's last cards (questions, answers, grades), so each question leads on from the one before.
Say "repeat" or "stop", or type the answer instead. Images on the front show while it asks, and the card with its
images shows after each answer. When the back has an image, the question asks you to describe it; the model only sees
images if "Card images" is on in Settings, otherwise you grade yourself (say again, hard, good or easy, or click). Each deck can have its own language, chosen in the dialog; its
subdecks use it too. The API key is entered in Settings › Dialog mode, stored in the local database, and only used in
the main process (`src/main/dialog.ts`). The speech recognition is a small Swift program (`native/speech/`), built
into `build/speech/` by `pnpm native` (with the PDF helper; also run by `pnpm dev` and `pnpm build`; needs the Xcode command line tools).
macOS asks once for the microphone and speech recognition, for "BrainSpace Speech".

An MCP server ([Model Context Protocol](https://modelcontextprotocol.io)) lets AI assistants such as Claude
work with your cards: list decks, search, add and edit cards, suspend or delete them (with undo), read
statistics, and study (next card, answer). Assistants are told how cards can be designed (headings, highlights,
colors, tables, foldable hints, formulas, code) and can shape whole decks (`create_deck`, `get_deck`, `update_deck` for name, place in the tree, description, icon,
background and study options, `move_cards`) and put images on cards: `add_image` stores a picture from a web
address, a file on the Mac or base64, and returns the `<img>` to use. It is off until switched on in Settings, listens only on
`127.0.0.1` while the app runs, and needs a bearer token; Settings shows the setup for Claude Code, Claude
Desktop and other clients. Changes made through it show in the window right away. See `src/main/mcp.ts`.

Card fields use a [Lexical](https://lexical.dev/) rich text editor. Its toolbar groups the formatting in menus:
paragraph style (text, heading, subheading, quote), bold, italic and underline, more (strikethrough, highlight,
subscript, superscript), text and background colors, lists, alignment, and insert (tables, formulas, code blocks,
images); inside a table its rows and columns can be added and removed. "HTML" shows the field's HTML to edit
directly. `src/shared/cardHtml.ts` lists this formatting: the MCP server accepts exactly that and removes the rest.
Code blocks ("</> Code" in the toolbar) are highlighted with [highlight.js](https://highlightjs.org/), which
detects the language unless one is chosen; it loads only when a card shows code. Code from Anki's syntax
highlighting add-on (a table of line numbers next to the code) becomes a plain code block.
Formulas use Anki's delimiters, `\( inline \)` and `\[ display \]`, and are typeset with MathJax
(loaded only when a card contains a formula). In the editor, formulas are shown typeset; "∑ Math" or a click
on a formula opens a dialog with highlighted TeX and a live preview. Typing `\( … \)` also creates a formula.

Cards can show images: use "Image" in the field's toolbar, paste an image, or drop one onto the field.
Before an image is inserted you can crop it. HEIC/HEIF photos (e.g. from an iPhone) are converted to JPEG
with macOS's built-in `sips`; on other systems HEIC is not supported.
Like in Anki, the field stores `<img src="file.png">` and the file is kept in `data/media/`.
The database backup does not include that folder; copy it separately. Deleting a card leaves its images in place.

Studying follows Anki's v3 scheduler: learning cards due within the learn ahead limit (20 minutes) count as due,
and are shown early when nothing else is left. Reviews are taken by due day, in random order within a day; new cards
deck by deck in tree order, spread evenly between the reviews. A card is only taken while its own deck and every deck
above it (up to the one studied) have room in their daily limits, and the review limit also caps new cards. A card
forgotten 8 times, then every 4 more, is a leech: it gets the tag "leech" and, if the deck's options say so, is
suspended. Suspending a card while studying takes it out until it is unsuspended in the deck's card list;
Undo (Z) takes back suspending as well as answers.

Not ported yet: filtered decks, preview mode, the load balancer, and FSRS parameter optimisation.
Every review is stored in `revlog`, so parameters can be fitted later.

## License

[AGPL-3.0-or-later](LICENSE): the scheduler is ported from Anki, which is AGPL-licensed.
`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs)
(BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
