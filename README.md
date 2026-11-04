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
pnpm dist       # release build into dist/ (unsigned), for the system it runs on
```

The macOS helpers in `native/` (speech recognition, PDF printing) need the Xcode command line tools. The
unsigned macOS app opens after a right-click › Open the first time.

Data: `pnpm dev` keeps the database and images in `data/` (not in Git), the packaged app in
`~/Library/Application Support/BrainSpace`. `BRAINSPACE_DATA_DIR` overrides both.

## Layout

- `src/shared/scheduler/` - the scheduler, pure TypeScript (Anki's state machine, `fsrs.ts` from fsrs-rs)
- `src/main/` - the main process (Bun): storage (`db.ts`), operations (`service.ts`), the UI's calls
  (`handlers.ts`), menu, MCP server, study assistant (`chat.ts`), import and dialog mode
- `src/renderer/` - the React UI; `bridge.ts` makes `window.api` from the RPC
- `src/shared/` - code for both sides: RPC messages, CSV, card HTML, shortcuts
- `native/` - the macOS helpers in Swift; `scripts/` - the dev server and build hooks; `resources/` - icons

## License

[AGPL-3.0-or-later](LICENSE): the scheduler is ported from Anki, which is AGPL-licensed.
`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs)
(BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
