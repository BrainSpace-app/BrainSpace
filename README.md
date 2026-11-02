# BrainSpace

Spaced-repetition flashcards for macOS, Windows and Linux, built with [Electrobun](https://electrobun.dev), React,
TypeScript and SQLite. The scheduler is a TypeScript port of Anki's (v3 scheduler, FSRS-6 or SM-2).

## Features

- Nested decks with their own options, study with keyboard shortcuts, tags, search and statistics
- Deck dashboards with a layout you can edit, icons and background images
- A rich text card editor with tables, formulas (MathJax), code (highlight.js) and images
- Share decks as deck files (`.bsdeck`, see [docs/deck-format.md](docs/deck-format.md)): a newer version updates the
  receiver's deck and keeps what they have learned. On macOS they open in BrainSpace with a double-click
- Import of Anki `.apkg` packages and CSV/TSV, export and database backup
- Print a deck as a PDF study sheet, in four designs
- Dialog mode (macOS): an OpenAI model quizzes you by voice; the API key is set in Settings
- An MCP server for AI assistants such as Claude (off until switched on in Settings)

Not ported yet: filtered decks, preview mode, the load balancer and FSRS parameter optimisation.

## Development

```sh
pnpm install
pnpm dev        # run the app; the UI hot-reloads, main process changes restart it
pnpm test
pnpm typecheck
pnpm dist       # release build into dist/ (unsigned), for the system it runs on
```

The macOS helpers in `native/` (speech recognition, PDF printing) need the Xcode command line tools. The
unsigned macOS app opens after a right-click › Open the first time.

Data: `pnpm dev` keeps the database and images in `data/` (not in Git), the packaged app in
`~/Library/Application Support/BrainSpace`. `BRAINSPACE_DATA_DIR` overrides both.

## Layout

- `src/shared/scheduler/` - the scheduler, pure TypeScript (Anki's state machine, `fsrs.ts` from fsrs-rs)
- `src/main/` - the main process (Bun): storage (`db.ts`), operations (`service.ts`), the UI's calls
  (`handlers.ts`), menu, MCP server, import and dialog mode
- `src/renderer/` - the React UI; `bridge.ts` makes `window.api` from the RPC
- `src/shared/` - code for both sides: RPC messages, CSV, card HTML, shortcuts
- `native/` - the macOS helpers in Swift; `scripts/` - the dev server and build hooks; `resources/` - icons

## License

[AGPL-3.0-or-later](LICENSE): the scheduler is ported from Anki, which is AGPL-licensed.
`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs)
(BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
