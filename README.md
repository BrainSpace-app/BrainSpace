# BrainSpace

Spaced-repetition flashcards built with Electron, React, TypeScript and SQLite.
The scheduler is a TypeScript port of Anki's.

## Commands

```sh
pnpm install
pnpm dev        # run the app; the UI hot-reloads, main and preload changes restart it
pnpm test       # scheduler tests (ported from Anki and fsrs-rs)
pnpm typecheck
pnpm build
```

If your shell sets `ELECTRON_RUN_AS_NODE=1`, the app starts as plain Node and crashes
(`Cannot read properties of undefined (reading 'whenReady')`). Run `unset ELECTRON_RUN_AS_NODE` first.

## Layout

- `src/shared/scheduler/` - the algorithm, pure TypeScript with no Electron dependency
  - `fsrs.ts` - FSRS-6 memory model (stability, difficulty, forgetting curve), ported from fsrs-rs v6.6.2
  - `types.ts`, `steps.ts`, `fuzz.ts`, `learning.ts`, `review.ts`, `relearning.ts` - Anki's card state machine
    (new -> learning -> review -> relearning), ported from `rslib/src/scheduler/states/`
  - `index.ts` - `nextStates(state, ctx)` returns the next state for each answer button
- `src/main/` - Electron main process
  - `study.ts` - deck options, study-day handling, fuzz seed, and due dates (the glue Anki keeps in `scheduler/answering/`)
  - `db.ts` - SQLite storage (`decks`, `cards`, and `revlog` for every answer), with schema migrations
  - `service.ts` - the app's operations (decks, cards, studying, undo, stats, import/export), no Electron dependency
  - `ipc.ts` - connects the service to the UI, plus the native file dialogs
  - `mcp.ts` - the MCP server for AI assistants (tools in `src/shared/mcpTools.ts`)
  - `media.ts` - the image folder, served to the UI as `bsmedia://media/<file name>`
  - `apkg.ts` - Anki package import (note fields and their images)
  - `stats.ts` - statistics
- `src/shared/csv.ts` - CSV/TSV import and export
- `src/preload/` - exposes `window.api` to the UI
- `src/renderer/` - React UI
  - `views/` - the pages: deck dashboards, Study, Settings
  - `components/` - dialogs (add cards, edit card, deck options), the sidebar, dashboard sections, and
    `ui.tsx` with small shared controls (icon button, segmented control, color swatches, name field, dialog buttons)
  - `hooks.ts` (`useRun` shows errors as a toast, `useLoad` fetches data), `data.ts` (import, export, backup),
    `settings.ts` (settings stored in the database), `decks.ts` (deck tree helpers), `images.ts`
- `reference/` - the original Rust sources the port was made from

## Features

Decks with per-deck options (daily limits, learning steps, FSRS or SM-2, desired retention), study with
keyboard shortcuts (space, 1-4, Z to undo), add/edit/delete/suspend/reset cards, tags, search, statistics,
CSV/TSV import and export, Anki `.apkg` import (including images, the learning progress and the review history; large packages show a progress bar), and database backup.

A bar at the top shows where you are (All decks › … › deck) and has back and forward (⌘[ ⌘]) and a button to hide the sidebar (⌘\\). The sidebar's edge can be dragged to change its width. The sidebar is a deck navigator: search (⌘K) finds decks and cards, decks fold open, + adds a deck, and
dragging a deck onto another nests it (onto "All decks" makes it top-level). Each deck opens a dashboard with
its progress, today's counts, statistics, subdecks and cards, plus buttons to study and add cards. A deck can
have an emoji icon and a background image for its dashboard (click the deck's icon). Dashboard sections (today,
progress, activity heatmap, subdecks, statistics, cards) can be folded, dragged into another order, set to half
or full width, and hidden; the layout is stored in the database, like the appearance settings. The activity
heatmap shows a year of study days with the daily average, share of days learned and streaks; answer times are
recorded from this version on. Importing an Anki package again gives cards that were imported before, and never studied here, their Anki progress. Settings has the theme,
a background tint, the accent color, the layout (sidebar side and width, content width, subdecks as tiles or a
list, density), and import, export and backup.

Decks nest to any depth, e.g. degree › semester › subject. Studying, browsing, counting or exporting a deck
includes its subdecks, within the selected deck's daily limits. As in Anki, a full deck name is written `Parent::Child`: import and export
use it, and typing `Semester 1::Math` as a new deck name creates both levels. Databases from before subdecks
existed are upgraded: deck names containing `::` (from earlier Anki imports) become real subdecks.

An MCP server ([Model Context Protocol](https://modelcontextprotocol.io)) lets AI assistants such as Claude
work with your cards: list decks, search, add and edit cards, suspend or delete them (with undo), read
statistics, and study (next card, answer). It is off until switched on in Settings, listens only on
`127.0.0.1` while the app runs, and needs a bearer token; Settings shows the setup for Claude Code, Claude
Desktop and other clients. Changes made through it show in the window right away. See `src/main/mcp.ts`.

Card fields use a [Lexical](https://lexical.dev/) rich text editor (bold, italic, underline, lists).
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

Not ported yet: filtered decks, preview mode, the load balancer, and FSRS parameter optimisation.
Every review is stored in `revlog`, so parameters can be fitted later.

## License

The files in `src/shared/scheduler/` other than `fsrs.ts` are ported from Anki, which is AGPL-3.0-or-later.
Code derived from them must also be AGPL-licensed if you distribute it.
`fsrs.ts` is ported from fsrs-rs (BSD-3-Clause).

The local SQLite database is stored in `data/brainspace.db` inside the project (excluded from Git). On first launch after this change, the previous database in Electron’s user data folder is copied using SQLite backup; the original is retained. Restart the app to switch database locations.
