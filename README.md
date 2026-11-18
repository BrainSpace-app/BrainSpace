# BrainSpace

Spaced-repetition flashcards for macOS, Windows and Linux, built with [Electrobun](https://electrobun.dev),
React, TypeScript and SQLite. Uses Anki's v3 scheduler with FSRS-6 or SM-2. FSRS is fitted to your own answers
once there are enough of them (it can be switched off in Settings).

## Features

- Nested decks, daily study limits, keyboard shortcuts, tags, search and statistics
- Customizable deck dashboards and a rich text editor with formulas, code, tables and images
- Card types: a card can also be studied as multiple choice, true/false, matching, cloze, ordering, typed answer or reversed (back to front),
  written by hand or suggested by Claude, with typed answers optionally checked by Claude
- Export decks as deck files (`.bsdeck`, see [docs/deck-format.md](docs/deck-format.md)); on macOS they open with a double-click
- Anki `.apkg` and CSV/TSV import, export, database backup and PDF study sheets
- A study assistant that explains topics, quizzes you and creates flashcards using your Claude subscription
- Voice quizzes on macOS using OpenAI (API key configured in Settings)
- An optional MCP server for external AI assistants, enabled in Settings
- Optional sync across devices through a cloud folder (iCloud Drive, Dropbox, …), WebDAV or a
  [sync server you run yourself](https://github.com/BrainSpace-app/BrainSpace-Server/blob/main/docs/self-hosting.md), end-to-end encrypted with a sync password
  ([how it works](docs/usage.md#sync-across-devices))
- Share decks with other people on a sync server; everyone keeps their own progress

Not yet supported: filtered decks, preview mode and the load balancer.

## Study assistant

Install [Claude Code](https://code.claude.com/docs/en/setup) and run `claude` once to sign in with your
subscription. BrainSpace finds it on `PATH`; you can also choose its path in Settings › Study assistant.
BrainSpace does not install Claude Code, handle its sign-in or store its credentials. It removes API keys
and provider overrides from the child environment to keep the session on your subscription.

Open the assistant from the top right or use Ask AI on a deck or card. Attach decks and cards with `@`,
or images and PDFs with the + button. Messages, attachments and any cards Claude reads are sent to
Anthropic; your subscription's usage limits apply. Claude can read your material and add cards directly;
changes to existing material and recorded study ratings require your approval. It has no shell or web access.
Conversations and attachments are saved locally; delete them from the conversation's ⋯ menu.

See the [usage guide](docs/usage.md) for attachment limits, editing, studying, voice mode, MCP setup and sync.

## Development

Requires Node 24 and pnpm (version pinned in `package.json`). macOS also needs the Xcode command line tools.

```sh
pnpm install
pnpm dev
pnpm typecheck
pnpm test
pnpm lint
```

Development data lives in `data/`; `BRAINSPACE_DATA_DIR` overrides the data directory.
Database backups exclude card images: copy the media folder separately.

- [Contributing](CONTRIBUTING.md)
- [Builds, packaging, CI and source layout](docs/development.md)

## License

[AGPL-3.0-or-later](LICENSE): the scheduler is ported from Anki, which is AGPL-licensed.
`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs)
(BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
