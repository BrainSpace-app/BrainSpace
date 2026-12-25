<div align="center">
  <img src="resources/icon-256.png" alt="BrainSpace" width="96" height="96" />
  <h1>BrainSpace</h1>
  <p>
    <strong>Local-first spaced-repetition flashcards, Spaces, Markdown notes, and PDFs for macOS, Windows, and Linux.</strong>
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
    <a href="docs/usage.md">Usage Guide</a>
  </p>
</div>

<br />

<p align="center">
  <img src="site/screenshots/home.webp" alt="BrainSpace home dashboard showing a starred Space, recently studied decks, and sidebar navigation" width="100%" />
</p>

BrainSpace is a desktop study app built with [Electrobun](https://electrobun.dev), React, TypeScript, and SQLite. It uses Anki's v3 scheduler with **FSRS-6** (automatically fitted to your own review history once there are enough answers, and optional in Settings) or **SM-2**. Your data stays local on your machine, with optional end-to-end encrypted sync across devices.

---

## A Look Inside

<table>
  <tr>
    <td width="50%">
      <img src="site/screenshots/ideas.webp" alt="A Space page for Semester 3 with statistics, exam prep checklist, and exam plan" />
      <p align="center"><strong>Spaces &amp; Dashboards</strong><br /><sub>Organize decks, notes, PDFs, checklists, and stats for each subject.</sub></p>
    </td>
    <td width="50%">
      <img src="site/screenshots/study.webp" alt="An Algorithms card with a Bellman–Ford formula and four FSRS rating buttons" />
      <p align="center"><strong>Active Studying</strong><br /><sub>Adaptive FSRS-6 scheduling, 7 card types, and MathJax formulas.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="site/screenshots/notes.webp" alt="Markdown note with formatted headings, wikilinks, and backlinks" />
      <p align="center"><strong>Markdown Notes</strong><br /><sub>Plain <code>.md</code> files with <code>[[wikilinks]]</code>, backlinks, and full-text search.</sub></p>
    </td>
    <td width="50%">
      <img src="site/screenshots/card-graph.webp" alt="Brain view of the card graph with colored regions for related topics" />
      <p align="center"><strong>Card Graph</strong><br /><sub>Explore how cards connect across decks by words or meaning.</sub></p>
    </td>
  </tr>
</table>

---

## Features

### Spaced Repetition & Cards
- **Adaptive scheduling:** Anki's v3 scheduler with FSRS-6 (fitted to your own answers) or SM-2, daily study limits, learning steps, and statistics.
- **7 card types on one schedule:** Study cards as front/back, multiple choice, true/false, matching, cloze, ordering, typed answer, or reversed — written by hand or suggested by an AI plug-in, with typed answers optionally checked by it.
- **Rich card editor:** Formulas (MathJax), syntax-highlighted code, tables, and images.
- **Organization:** Nested decks, customizable deck dashboards, tags, search, and keyboard shortcuts.

### Spaces, Notes & PDFs
- **Spaces:** Turn any folder into a dedicated page for a subject, grouping its decks, Markdown notes, slides, and other files into widgets — with custom icons, backgrounds, and undo ([help](docs/help/spaces.md)).
- **Markdown notes & PDFs:** Take linked Markdown notes with `[[wikilinks]]` and backlinks, and view lecture slides in the built-in PDF viewer with highlights, diagram crops, and page-linked cards.
- **Card graph:** Visualize relationships across your decks as a topic map or memory-strength brain view.

### Sharing, Import & Sync
- **Deck & Space files:** Share decks as `.bsdeck` ([format](docs/deck-format.md); opens on double-click on macOS) or export an entire folder/space as `.bsspace` ([format](docs/space-format.md)). Import `.bsdeck`, `.bsspace`, or Anki `.apkg` files into any folder by dropping them there.
- **Interoperability:** Anki `.apkg` and CSV/TSV import/export, database backups, and printable PDF study sheets.
- **End-to-end encrypted sync:** Optionally sync across devices through a cloud folder (iCloud Drive, Dropbox, OneDrive, Syncthing, …), WebDAV, or a [sync server you run yourself](https://github.com/BrainSpace-labs/BrainSpace-Server/blob/main/docs/self-hosting.md), encrypted with your sync password ([how it works](docs/usage.md#sync-across-devices)).
- **Shared decks:** Share decks with other people on a sync server, at once or as an invitation they accept, with each other's key verified by comparing words, presence while editing, a restorable card history, and ownership that can be handed over; everyone keeps their own progress.

### Extensibility & Optional AI
- **Plug-in manager:** Extend almost every part of the app through plug-ins installed, updated, toggled, and removed in Settings › Plug-ins.
- **Optional MCP server:** Connect external AI assistants directly to your local decks when enabled in Settings.

> **Not yet supported:** filtered decks, preview mode, and the load balancer.

---

## Download

Prebuilt packages for macOS, Windows, and Linux are available on the [GitHub Releases](https://github.com/BrainSpace-labs/BrainSpace/releases) page:

| Platform | Packages |
| --- | --- |
| **macOS** | `.dmg` (Apple Silicon & Intel) |
| **Windows** | Installer (`-Setup.zip`) or portable `.zip` |
| **Linux** | `.deb` (Debian/Ubuntu) and `.AppImage` |

---

## Plug-ins

Plug-ins are installed from **Settings › Plug-ins** using a `.bsplugin` file or a folder. Before installing or running anything, the manager displays what the plug-in declares it does and asks for confirmation.

Each plug-in runs in its own process with its own settings and data folder, and is checked every time it loads. If a plug-in crashes, hangs, or breaks studying, cards, the deck list, import/export, or the database, it is automatically disabled with a notice explaining which plug-in failed and why.

> [!NOTE]
> Plug-in load checks protect stability, **not security**. A plug-in is a program that can do anything you can do on your computer — install plug-ins only from people you trust.

Documentation: [Writing plug-ins](docs/plugins.md) · [Using plug-ins](docs/help/plugins.md) · [Plug-in contract](specs/plugins.md)

### Repository Plug-ins

These optional plug-ins live in this repository (and are not bundled into the core app):

| Plug-in | Path | Description |
| --- | --- | --- |
| **Dialog mode** | [`plugins/dialog`](plugins/dialog/README.md) | Voice quizzes on macOS using an OpenAI model and macOS speech recognition |
| **Meaning** | [`plugins/embeddings`](plugins/embeddings/README.md) | Compares cards by semantic meaning in the card graph |

Build all repository plug-ins into `build/plugins/<id>.bsplugin`:

```sh
pnpm plugins:build
```

---

## Development

### Prerequisites

- **Node.js 24**
- **pnpm** (version pinned in `package.json`; run `corepack enable` to use it automatically)
- **macOS:** Xcode Command Line Tools (for native helpers in `native/`)

### Commands

```sh
pnpm install      # install dependencies
pnpm dev          # start the app in development mode
pnpm typecheck    # run TypeScript checks
pnpm test         # run the Vitest test suite
pnpm lint         # run ESLint
```

### Data & Backups

- Development data is stored in `data/`; set `BRAINSPACE_DATA_DIR` to override the data directory.
- Database backups exclude card images — copy the media folder separately when backing up manually.

### Further Reading

- [Usage guide](docs/usage.md)
- [Contributing guidelines](CONTRIBUTING.md)
- [Builds, packaging, CI, and source layout](docs/development.md)
- [Mobile app for Android and iOS](docs/mobile.md) (Capacitor, installed by hand; not in the app stores)

---

## License

[AGPL-3.0-or-later](LICENSE) — the scheduler is ported from Anki, which is AGPL-licensed.

`src/shared/scheduler/fsrs.ts` is ported from [fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs) (BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
