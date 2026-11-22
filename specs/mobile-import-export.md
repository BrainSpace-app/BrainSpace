# Mobile import and export

PR: https://github.com/BrainSpace-app/BrainSpace/pull/72 (targets `feat/mobile-capacitor`)

## Goal

In the mobile app a deck can be shared as a deck file (`.bsdeck`) and a deck file or an Anki package (`.apkg`) can
be imported, as on the desktop. People who used Anki before can bring their decks to the phone.

## Acceptance criteria

- [ ] The deck page shows "Share" on mobile, and "Import deck file…" and "Import Anki package…" are in the deck menu
      of the start page, as on the desktop. CSV import/export, printing and the card graph stay desktop-only.
- [ ] Sharing opens the existing share dialog (`ExportDeckFileDialog`: with or without progress, chosen cards). Its
      size estimate works (`data:deckFileInfo`). "Save" writes the file to the app's cache folder and opens the
      system share sheet (Android/iOS) with it, so it can go to Files, Drive, a messenger, …
- [ ] "Import deck file…" opens the system file picker. The chosen file is shown in the existing import dialog
      (`ImportDeckFileDialog`) with the same plan as on the desktop (new, updated, unchanged, removed, conflicts),
      and importing it, the progress overlay and undo work as on the desktop.
- [ ] "Import Anki package…" opens the file picker for an `.apkg` and imports its cards and images with the
      progress overlay, as on the desktop. Old (`collection.anki2`/`.anki21`) and new (`.anki21b`, zstd) packages
      work.
- [ ] Images of imported cards show on the phone. Images of shared cards are in the file.
- [ ] A deck file made on the phone imports on the desktop and the other way round, with the same card and deck
      hashes (so a later update is recognized as an update, not as new cards).
- [ ] Cancelling the picker or the share sheet does nothing and shows no error.
- [ ] Tests (Vitest, Node): the worker's import/export handlers with an in-memory media store, round trip of a deck
      file between the desktop's `MediaStore` and the mobile media; reading an `.apkg` from bytes with SQLite-WASM.
      The test in `dispatch.test.ts` that every channel has an answer keeps passing.

## Implementation notes

- **No Node in the shared code.** `deckFile.ts`, `apkg.ts` and `importApkg.ts` run in the mobile database worker, so
  they must not need `node:fs`, `node:path` or `node:crypto` (`src/mobile/node.ts` makes them throw).
  - The desktop keeps `node:crypto` and `node:path`. In the mobile build `src/mobile/node.ts` (already the alias for
    `node:*`) gets a working `createHash('sha256')` on `@noble/hashes` (new dependency; synchronous, because hashes
    are made inside store transactions, where WebCrypto's async digest cannot be awaited) and a working `extname`.
    A test checks that both give the same hashes as Node.
  - Reading files (`readFileSync(path)`) moves out to the callers: the code takes bytes.
  - `apkg.ts` opens the Anki collection through a function it is given, instead of writing a temp file and calling
    `openDatabase`. The desktop keeps the temp file and bun:sqlite, the worker uses SQLite-WASM's
    `sqlite3_deserialize` on the bytes (the app's own `@sqlite.org/sqlite-wasm`, no new dependency).
- **Media behind an interface.** `deckFile.ts` and `importApkg.ts` take a `MediaFiles` (`read(name)`,
  `save(name, data)`, `saveImage(name, data)`, synchronous) instead of `MediaStore`. The desktop's `MediaStore`
  implements it. Capacitor's Filesystem only runs in the window, not in the worker, so the worker gets a
  `MemoryMedia`:
  - The window lists `media/` (`Filesystem.readdir`) and hands the names to the worker.
  - Images the code wants to read (for the hashes of local cards when sharing or planning an import) are loaded by
    the window and sent along. To learn which ones, the worker first runs the step with a reader that records the
    names it is asked for, and then again with the images loaded. Reading has no side effects, so the second run
    gives the same result.
  - Saving does not write: `MemoryMedia` picks the name (a name that is taken gets the hash suffix, as
    `MediaStore.save` does when the content differs) and collects the files. The window then writes them to
    `media/` with Capacitor before the result is reported.
- **Where things run.** The mobile bridge (`src/mobile/bridge.ts`) answers the `data:` channels for deck files and
  Anki locally: it picks files (`<input type="file">`), reads and writes `media/`, shares (`@capacitor/share`, new
  dependency, with `Filesystem.writeFile` to `Directory.Cache`) and emits `deckFile:progress` and
  `import:progress` to the window's listeners. The database work runs in the worker on new worker-only channels
  (e.g. `mobile:packDeck`, `mobile:openDeckFile`, `mobile:importDeckFile`, `mobile:importApkg`). `dispatch.ts`
  keeps `data:` desktop-only except the channels the bridge answers.
- Images go between window and worker as `Uint8Array`s in `postMessage` (structured clone). Anki packages are read
  in batches, as on the desktop, so a large package does not need all its images in memory twice at once.
- `isMobile` checks in `Dashboard.tsx` (and wherever the menu items and the Share button are hidden) are reduced to
  CSV, printing and the card graph.

## Out of scope

- Opening a `.bsdeck` or `.apkg` from another app ("Open with BrainSpace", Android intent filters, iOS document
  types). A follow-up.
- CSV import/export, backups, printing and the card graph on mobile.
- Anki export.
- A fixed signing key for the APK.
