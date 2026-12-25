<div align="center">
  <img src="resources/icon-256.png" alt="BrainSpace" width="96" height="96" />
  <h1>BrainSpace</h1>
  <p>
    <strong>Your flashcards, notes and PDFs for each subject in one place, on your own computer.</strong>
  </p>
  <p>
    <a href="https://github.com/BrainSpace-labs/BrainSpace/releases"><img src="https://img.shields.io/github/v/release/BrainSpace-labs/BrainSpace?style=flat-square&color=EF7D5F" alt="Latest Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-4A62A8?style=flat-square" alt="License: AGPL-3.0-or-later" /></a>
    <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-1F2A47?style=flat-square" alt="Platforms: macOS, Windows, Linux" />
    <a href="https://brainspace-labs.github.io/BrainSpace/en/"><img src="https://img.shields.io/badge/website-brainspace-F9C74A?style=flat-square&labelColor=111729" alt="Website" /></a>
  </p>
  <p>
    <a href="#download">Download</a> ·
    <a href="#features">Features</a> ·
    <a href="#plug-ins">Plug-ins</a> ·
    <a href="#development">Development</a> ·
    <a href="docs/help/getting-started.md">Getting started</a>
  </p>
</div>

<br />

<p align="center">
  <img src="site/screenshots/home.webp" alt="BrainSpace home dashboard showing a starred Space, recently studied decks, and sidebar navigation" width="100%" />
</p>

BrainSpace is a free, open-source study app for macOS, Windows and Linux. It is made for students with several subjects
at once, and works just as well for languages or anything else you want to remember.

Anki has the scheduler but not your material. Notion has the material but not the scheduler. BrainSpace keeps both
together: a **Space** holds a subject's decks, notes and lecture slides, and you start studying right there.

## Download

Get the latest version from [GitHub Releases](https://github.com/BrainSpace-labs/BrainSpace/releases/latest). Every
package comes for x64 (Intel or AMD) and arm64 (on a Mac: Apple Silicon).

| System | Package |
| --- | --- |
| **macOS** | `.dmg` |
| **Windows** | Installer (`-Setup.zip`) or portable app (`.zip`) |
| **Linux** | `.deb` (Debian, Ubuntu) or `.AppImage` |

> [!IMPORTANT]
> The app is not signed yet, so your system may warn you the first time. On macOS, right-click the app and choose
> **Open**. If that is not offered, try to open it once, then click **Open Anyway** in
> **System Settings › Privacy & Security**. More help is in [Troubleshooting](docs/help/troubleshooting.md).

New here? Start with [Getting started](docs/help/getting-started.md), or bring your
[Anki decks and progress](docs/help/data.md#anki-packages) with you.

## A look inside

<table>
  <tr>
    <td width="50%">
      <img src="site/screenshots/ideas.webp" alt="A Space page for Semester 3 with statistics, exam prep checklist, and exam plan" />
      <p align="center"><strong>Spaces &amp; Dashboards</strong><br /><sub>One page per subject for its decks, notes, PDFs, checklists and statistics.</sub></p>
    </td>
    <td width="50%">
      <img src="site/screenshots/study.webp" alt="An Algorithms card with a Bellman–Ford formula and four FSRS rating buttons" />
      <p align="center"><strong>Active Studying</strong><br /><sub>Each card comes back when you are about to forget it.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="site/screenshots/notes.webp" alt="Markdown note with formatted headings, wikilinks, and backlinks" />
      <p align="center"><strong>Markdown Notes</strong><br /><sub>Plain <code>.md</code> files with <code>[[wikilinks]]</code>, backlinks and search.</sub></p>
    </td>
    <td width="50%">
      <img src="site/screenshots/card-graph.webp" alt="Brain view of the card graph with colored regions for related topics" />
      <p align="center"><strong>Card Graph</strong><br /><sub>See how cards connect across your decks.</sub></p>
    </td>
  </tr>
</table>

## Features

- **[Scheduling](docs/help/studying.md):** Anki's v3 scheduler with FSRS-6, which can fit itself to your own answers, or
  SM-2.
- **[Cards](docs/help/card-types.md):** front and back, multiple choice, true or false, matching, cloze, ordering, typed
  answer and reversed, all on one schedule per card. Formulas, code, tables and images work too.
- **[Spaces](docs/help/spaces.md):** turn any folder into a page for a subject and arrange its material in widgets.
- **[Notes](docs/help/notes.md) and [PDFs](docs/help/pdfs.md):** link Markdown notes with `[[wikilinks]]`, highlight
  slides, and make cards that lead back to their page.
- **[Card graph](docs/help/card-graph.md):** see how your cards relate and which ones are fading.
- **[Calendar](docs/help/calendar.md) and [reminders](docs/help/studying.md#study-reminders):** keep exams, deadlines and
  study blocks in view, and get a daily reminder when cards are waiting. \*
- **[Import and export](docs/help/data.md):** Anki packages, CSV, deck files and printable study sheets.
- **[Sync and sharing](docs/help/sync.md):** optional end-to-end encrypted sync of decks and progress through a cloud
  folder or WebDAV. With a
  [sync server you run yourself](https://github.com/BrainSpace-labs/BrainSpace-Server/blob/main/docs/self-hosting.md), you
  can also share decks. \*
- **[AI, if you want it](docs/help/ai.md):** connect an assistant to your decks through the built-in MCP server. It is off
  until you turn it on.
- **[Mobile app](docs/mobile.md):** study on Android and iOS. It is not in the app stores; you build and install it
  yourself. \*

\* Not in version 0.3.2, the latest release. For the sync entry, this is only the sync server and shared decks. To use
these features now, [run the app from source](#development).

**Not supported yet:** filtered decks, preview mode and the load balancer.

## Plug-ins

Plug-ins can add to almost every part of the app. Install them from a `.bsplugin` file or a folder in
**Settings › Plug-ins**. If one breaks something, BrainSpace turns it off and tells you why.

> [!WARNING]
> A plug-in is a program that can do anything you can do on your computer. The app's checks protect stability, not
> security, so install plug-ins only from people you trust.

Two optional plug-ins live in this repository. `pnpm plugins:build` builds them into `build/plugins/`.

| Plug-in | What it does |
| --- | --- |
| [Dialog mode](plugins/dialog/README.md) | Quizzes you by voice on macOS, with your own OpenAI API key |
| [Meaning](plugins/embeddings/README.md) | Compares cards in the card graph by what they mean |

Read more about [using plug-ins](docs/help/plugins.md) and [writing your own](docs/plugins.md).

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
