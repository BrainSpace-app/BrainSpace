# BrainSpace

Spaced-repetition flashcards for macOS, Windows and Linux, built with [Electrobun](https://electrobun.dev),
React, TypeScript and SQLite. Uses Anki's v3 scheduler with FSRS-6 or SM-2. FSRS is fitted to your own answers
once there are enough of them (it can be switched off in Settings).

## Features

- Nested decks, daily study limits, keyboard shortcuts, tags, search and statistics
- Customizable deck dashboards and a rich text editor with formulas, code, tables and images
- Spaces: a folder made into a page for a subject, with its decks, Markdown notes, slides and other files in groups
  of modules, its own icon and background, and undo for its changes ([help](docs/help/spaces.md))
- Card types: a card can also be studied as multiple choice, true/false, matching, cloze, ordering, typed answer or reversed (back to front),
  written by hand or suggested by an AI plug-in, with typed answers optionally checked by it
- Share decks as deck files (`.bsdeck`, see [docs/deck-format.md](docs/deck-format.md)); on macOS they open with a double-click
- Anki `.apkg` and CSV/TSV import, export, database backup and PDF study sheets
- Plug-ins that extend almost every part of the app, installed, updated, switched off and removed in the plug-in manager;
  each one is checked every time it loads, so a faulty plug-in is turned off and never stops the app or its core features
- Plug-ins that ship in this repository (not part of the app): voice quizzes on macOS using OpenAI (`plugins/dialog`) and card similarity by meaning (`plugins/embeddings`)
- An optional MCP server for external AI assistants, enabled in Settings
- Optional sync across devices through a cloud folder (iCloud Drive, Dropbox, …), WebDAV or a
  [sync server you run yourself](https://github.com/BrainSpace-app/BrainSpace-Server/blob/main/docs/self-hosting.md), end-to-end encrypted with a sync password
  ([how it works](docs/usage.md#sync-across-devices))
- Share decks with other people on a sync server: at once or as an invitation they accept, with each other's key
  verified by comparing words, presence while editing, a restorable card history, and ownership that can be handed
  over; everyone keeps their own progress

Not yet supported: filtered decks, preview mode and the load balancer.

## Plug-ins

Plug-ins are installed from the plug-in manager (Settings › Plug-ins) from a `.bsplugin` file or a folder; the manager
shows what a plug-in says it does and asks for confirmation before anything is installed or run. A plug-in's script
runs in its own process, its settings and files are in their own folder, and every time a plug-in loads it is checked,
so a plug-in that crashes, hangs or breaks studying, cards, the deck list, import/export or the database is turned off
with a note saying which one and why. This is not a sandbox: a plug-in is a program that can do anything the user can
do, the checks do not find harmful plug-ins, and plug-ins should only be installed from people you trust. See
[docs/plugins.md](docs/plugins.md) for how they work and how to write one, [docs/help/plugins.md](docs/help/plugins.md)
for using them, and [specs/plugins.md](specs/plugins.md) for the contract.

```sh
pnpm plugins:build   # build/plugins/<id>.bsplugin for each plug-in in plugins/
```

- **Dialog mode** (`plugins/dialog`): studies by voice with an OpenAI model and macOS speech recognition.
- **Meaning** (`plugins/embeddings`): compares cards by meaning in the card graph.

See the [usage guide](docs/usage.md) and each plug-in's README.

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
