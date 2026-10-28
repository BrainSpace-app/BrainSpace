# BrainSpace

Spaced-repetition flashcards built with Electron, React, TypeScript and SQLite.
The scheduler is a TypeScript port of Anki's.

## Commands

```sh
pnpm install
pnpm dev        # run the app with hot reload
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
  - `media.ts` - the image folder, served to the UI as `bsmedia://media/<file name>`
  - `apkg.ts` - Anki package import (note fields and their images)
  - `stats.ts` - statistics
- `src/shared/csv.ts` - CSV/TSV import and export
- `src/preload/` - exposes `window.api` to the UI
- `src/renderer/` - React UI (Decks, Study, Add, Browse, Stats)
- `reference/` - the original Rust sources the port was made from

## Features

Decks with per-deck options (daily limits, learning steps, FSRS or SM-2, desired retention), study with
keyboard shortcuts (space, 1-4, Z to undo), add/edit/delete/suspend/reset cards, tags, search, statistics,
CSV/TSV import and export, Anki `.apkg` import (including images), and database backup.

Card fields use a [Lexical](https://lexical.dev/) rich text editor (bold, italic, underline, lists).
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
