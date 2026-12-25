<div align="center">
  <img src="resources/icon-256.png" alt="" width="112" height="112" />
  <h1>BrainSpace</h1>
  <p><strong>Your flashcards, notes and PDFs for each subject in one place, on your own computer.</strong></p>
  <p>
    <a href="#download">Download</a> ·
    <a href="docs/help/getting-started.md">Getting started</a> ·
    <a href="https://brainspace-labs.github.io/BrainSpace/en/">Website</a> ·
    <a href="CONTRIBUTING.md">Contributing</a>
  </p>
  <p>
    <a href="https://github.com/BrainSpace-labs/BrainSpace/releases/latest"><img src="https://img.shields.io/github/v/release/BrainSpace-labs/BrainSpace?style=flat-square&color=EF7D5F&labelColor=1F2A47" alt="Latest release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-EF7D5F?style=flat-square&labelColor=1F2A47" alt="License: AGPL-3.0-or-later" /></a>
  </p>
</div>

<img src="site/screenshots/home.webp" alt="BrainSpace home page with the cards due today, a starred Space and recently studied decks" width="100%" />

BrainSpace is a free, open-source study app for macOS, Windows and Linux. It is made for students with several subjects
at once, and works just as well for languages or anything else you want to remember.

Anki has the scheduler but not your material. Notion has the material but not the scheduler. BrainSpace keeps both
together.

## Download

Get BrainSpace from the [latest release](https://github.com/BrainSpace-labs/BrainSpace/releases/latest), for x64 and arm64:

- **macOS:** `.dmg`
- **Windows:** `-Setup.zip` (installer) or `.zip` (portable)
- **Linux:** `.deb` (Debian, Ubuntu) or `.AppImage`

The app is not signed yet, so your system may warn you the first time. On macOS, right-click the app and choose **Open**,
or click **Open Anyway** in **System Settings › Privacy & Security** after the first try.
[Troubleshooting](docs/help/troubleshooting.md) has more help.

Coming from Anki? [Bring your decks and progress with you](docs/help/data.md#anki-packages).

## Features

### A Space for every subject

Turn any folder into a page that holds a subject's decks, notes, slides, checklists and statistics, and start studying
right there. [More about Spaces](docs/help/spaces.md)

<img src="site/screenshots/ideas.webp" alt="A Space page for Semester 3 with statistics, an exam prep checklist and an exam plan" width="100%" />

### Study at the right moment

Each card comes back when you are about to forget it. BrainSpace uses Anki's v3 scheduler with FSRS-6, which can fit
itself to your own answers, or SM-2. A card can also be asked as multiple choice, true or false, matching, cloze,
ordering, typed answer or reversed. [More about studying](docs/help/studying.md)

<img src="site/screenshots/study.webp" alt="An Algorithms card with a formula and the four rating buttons" width="100%" />

### Notes and PDFs next to your cards

Write Markdown notes, link them with `[[wikilinks]]`, and highlight lecture slides in the built-in PDF viewer. Cards you
make from a slide lead back to its page. More about [notes](docs/help/notes.md) and [PDFs](docs/help/pdfs.md)

<img src="site/screenshots/notes.webp" alt="A Markdown note with headings, a link and the notes that link to it" width="100%" />

### See how it all connects

The card graph shows how your cards relate across decks and which ones are fading.
[More about the card graph](docs/help/card-graph.md)

<img src="site/screenshots/card-graph.webp" alt="The brain view of the card graph with a colored region for each topic" width="100%" />

### And more

- **Import and export:** [Anki packages, CSV, deck files and printable study sheets](docs/help/data.md).
- **Encrypted sync:** optional, for decks and progress, [through a cloud folder or WebDAV](docs/usage.md#sync-across-devices).
- **AI, if you want it:** connect an assistant to your decks through the [built-in MCP server](docs/help/ai.md).
- **Plug-ins:** [add to almost every part of the app](#plug-ins).

Not supported yet: filtered decks, preview mode and the load balancer.

### Not released yet

These are newer than version 0.3.2. To try them now, [run the app from source](#development).

- **Calendar and reminders:** [exams, deadlines and study blocks](docs/help/calendar.md), and a
  [daily reminder](docs/help/studying.md#study-reminders) when cards are waiting.
- **Shared decks:** [study a deck together](docs/help/sync.md) through a
  [sync server you run yourself](https://github.com/BrainSpace-labs/BrainSpace-Server/blob/main/docs/self-hosting.md).
- **Mobile app:** [study on Android and iOS](docs/mobile.md). It is not in the app stores, so you build it yourself.

## Plug-ins

Install a plug-in from a `.bsplugin` file or a folder in **Settings › Plug-ins**. If one breaks something, BrainSpace
turns it off and tells you why. Read more about [using plug-ins](docs/help/plugins.md) and
[writing your own](docs/plugins.md).

> [!WARNING]
> A plug-in can do anything you can do on your computer. Install plug-ins only from people you trust.

Two optional plug-ins live in this repository. `pnpm plugins:build` builds them into `build/plugins/`.

- **[Dialog mode](plugins/dialog/README.md)** quizzes you by voice on macOS, with your own OpenAI API key.
- **[Meaning](plugins/embeddings/README.md)** compares cards in the card graph by what they mean.

## Development

BrainSpace is built with [Electrobun](https://electrobun.dev), React, TypeScript and SQLite. You need Node.js 24 and pnpm
(`corepack enable` picks the right version). On macOS you also need the Xcode Command Line Tools.

```sh
pnpm install
pnpm dev          # run the app
pnpm typecheck
pnpm lint
pnpm test
```

`pnpm dev` keeps its data in `data/`, apart from an installed app.

- [Contributing](CONTRIBUTING.md): how to take part
- [Development reference](docs/development.md): packaging, CI and source layout
- [Usage reference](docs/usage.md): how the app behaves in detail
- File formats: [decks](docs/deck-format.md), [spaces](docs/space-format.md) and [sync](docs/sync-format.md)

## License

[AGPL-3.0-or-later](LICENSE) — the scheduler is ported from Anki, which is AGPL-licensed.

`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs) (BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
