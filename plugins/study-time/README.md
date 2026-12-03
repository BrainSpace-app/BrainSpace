# Study time plug-in

Keeps the time you spend answering cards and shows it in the **Statistics** of every space. A plug-in of this repository
(see [docs/plugins.md](../../docs/plugins.md)).

BrainSpace already measures how long each answer takes. This plug-in reads those times for the decks of a space (or of
all decks), **saves** them, and shows today, the last seven days, the last fourteen days as bars, and the total. A day
stays in the saved times when its reviews are gone later (a deck was deleted, or its cards were made new again).

## Where it shows

The block **Study time** is a statistics block (`statsBlocks`, section 1.14 of the plug-in guide): it is inside the
Statistics module of each space (the space's decks), on the start page's Statistics (all decks), and below the
statistics of a folder. It is not a module of its own that can be added to a group; that would need a change in the
app's space modules.

**Save as note** writes the saved times of every space into the note `Study time` in the notes folder, as Markdown
tables, newest day first.

## What it reads, writes, runs and sends

- **Reads:** the days of the decks of the page it is shown on (answers and time per day), given by the app.
- **Writes:** the saved times in its own settings (`<data dir>/plugin-data/study-time/settings.json`, the key `log`, up
  to 200 spaces), and, when you press **Save as note**, the note `Study time.md` in the notes folder.
- **Runs and sends:** nothing; no network, no programs.
- **Permissions:** `files` (the note).

## Build and install

```
pnpm plugins:build                                          # build/plugins/study-time/ and build/plugins/study-time.bsplugin
node plugins/study-time/build.mjs data/plugins/study-time   # straight into the data folder of pnpm dev
```

## Parts

- `src/log.ts`: merging days into the saved log, durations and the Markdown (tested in `src/log.test.ts`).
- `src/main.ts`: the script: `save` (keeps the days of a scope) and `saveNote`.
- `src/ui.tsx`, `src/StudyTime.tsx`: the statistics block.
- `build.test.mjs`: builds the plug-in and checks the manifest, the window module and the script.
