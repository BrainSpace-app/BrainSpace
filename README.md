<div align="center">
  <img src="resources/icon-256.png" alt="" width="96" height="96" />
  <h1>BrainSpace</h1>
  <p>Flashcards, notes and PDFs for each subject in one place, on your own computer.</p>
  <p>
    <a href="https://github.com/BrainSpace-labs/BrainSpace/releases/latest">Download</a> ·
    <a href="docs/help/getting-started.md">Getting started</a> ·
    <a href="https://brainspace-labs.github.io/BrainSpace/en/">Website</a>
  </p>
</div>

<img src="site/screenshots/home.webp" alt="BrainSpace home page with the cards due today, a starred Space and recently studied decks" width="100%" />

BrainSpace is a free study app for macOS, Windows and Linux.

- **[Study](docs/help/studying.md)** with Anki's scheduler, using FSRS-6 or SM-2, and [several card types](docs/help/card-types.md).
- **[Spaces](docs/help/spaces.md)** keep a subject's decks, [notes](docs/help/notes.md) and [PDFs](docs/help/pdfs.md) together.
- **[Import](docs/help/data.md)** your decks and progress from Anki.
- **[Sync](docs/usage.md#sync-across-devices)** across your devices if you want to, end-to-end encrypted.
- **[Plug-ins](docs/help/plugins.md)** add what you are missing. Install only those you trust.

On Android, [add BrainSpace to Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/BrainSpace-labs/BrainSpace) to install the
[mobile app](docs/mobile.md) and get its updates.

The desktop app is not signed yet. If your system blocks it, see [Troubleshooting](docs/help/troubleshooting.md).

## Development

You need Node.js 24 and pnpm, and on macOS the Xcode Command Line Tools.

```sh
pnpm install
pnpm dev
```

See [Contributing](CONTRIBUTING.md), the [development reference](docs/development.md), [writing plug-ins](docs/plugins.md)
and the [mobile app](docs/mobile.md) for Android and iOS.

## License

[AGPL-3.0-or-later](LICENSE). The scheduler is ported from Anki (AGPL) and
[fsrs-rs](https://github.com/open-spaced-repetition/fsrs-rs) (BSD-3-Clause, Copyright (c) 2023, Open Spaced Repetition).
