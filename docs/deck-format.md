# BrainSpace deck files (`.bsdeck`)

A deck file holds one deck with its subdecks, their cards and the images they use. It is used to share a deck, and to
move it to another device. The code is in `src/main/deckFile.ts`. A JSON schema of the JSON files is in
[`deck-format.schema.json`](deck-format.schema.json).

This document describes **format version 1**.

## The file

A zip archive:

| Entry           | Required | Content                                                                    |
| --------------- | -------- | -------------------------------------------------------------------------- |
| `manifest.json` | yes      | What the file is: format version, top deck, counts, author, date           |
| `deck.json`     | yes      | The decks and the cards                                                    |
| `progress.json` | no       | The learning progress, only when the user chose to include it              |
| `media/<name>`  | no       | The images the decks and cards use, each once, named by its content hash   |

JSON files are deflated. Images are stored as they are, because they are compressed already.

## `manifest.json`

```json
{
  "format": "brainspace-deck",
  "version": 1,
  "compatible": 1,
  "app": "0.1.0",
  "exportedAt": 1793703600000,
  "author": "Ada",
  "name": "Biology",
  "icon": "🧬",
  "description": "All of biology",
  "decks": 2,
  "cards": 120,
  "progress": false,
  "partial": false
}
```

- `format`: always `brainspace-deck`.
- `version`: the format version the file was written in.
- `compatible`: the oldest format version that can read the file's essentials. A reader older than that refuses the
  file and asks the user to update BrainSpace. Raise it only when old readers would import the file wrongly.
- `app`: the BrainSpace version that wrote the file.
- `exportedAt`: epoch milliseconds.
- `author`: optional. The name the sharer entered.
- `name`, `icon`, `description`, `decks`, `cards`, `progress`: the preview shown before importing. The importer counts
  decks and cards itself.
- `partial`: optional, false when missing. True when the file holds only some of the deck's cards (shared single
  cards, all in the top deck). The cards it leaves out were not removed from the deck, so an update removes none, and
  cards the receiver has already stay in their decks.

## `deck.json`

```json
{
  "decks": [
    {
      "uid": "7337d6b0-…",
      "parent": null,
      "name": "Biology",
      "description": "All of biology",
      "icon": "🧬",
      "cover": "6b7fa434f92a8b80aab02d9bf1a12e49.png",
      "dashboard": [{ "id": "t1", "kind": "text", "w": 2, "collapsed": false, "hidden": false, "html": "<p>…</p>" }],
      "options": { "newPerDay": 15, "learnSteps": [1, 5, 30] }
    }
  ],
  "cards": [{ "uid": "c5a1…", "deck": "7337d6b0-…", "front": "<b>DNA</b>?", "back": "The genome", "tags": "basics" }]
}
```

Decks:

- `uid`: a stable id (a UUID), the same in every version of the deck. Updates find the deck by it.
- `parent`: the `uid` of the deck above it. It is null for the top deck, which comes first; every parent comes before
  its subdecks.
- `cover`: the dashboard's background image, a file in `media/`.
- `dashboard`: the deck's own dashboard layout, or null for the default one. It is the layout as BrainSpace stores it
  (see `src/renderer/src/components/DashboardSection.tsx`). Image blocks name files in `media/`, and text blocks may
  contain `<img src="…">` like cards do.
- `options`: the deck's study options as stored, i.e. the values set for this deck. Missing ones take their defaults.
  The importer keeps only options it knows that have the right type.

Cards:

- `uid`: a stable id, the same in every version of the deck.
- `deck`: the `uid` of its deck.
- `front`, `back`: HTML, as BrainSpace stores it (see `src/shared/cardHtml.ts`). Images are `<img src="<name>">`, where
  `<name>` is a file in `media/`.
- `tags`: separated by spaces.
- `variants` (optional): the card's other types, such as multiple choice or cloze, as BrainSpace stores them (see
  `src/shared/cardTypes.ts`); left out when the card has none. Variants a reader cannot use are skipped. A card's
  hash includes them only when it has some, so cards without them match files written before they existed.

## `progress.json`

Only there when the sharer included their learning progress. It lists the cards they studied (or suspended); new
cards have no entry. A learner's bookmarks are their own and are never written to the file, with or without progress:

```json
{
  "cards": {
    "c5a1…": {
      "state": { "kind": "review", "…": "…" },
      "due": 1793790000000,
      "reps": 2,
      "lastReview": 1793703600000,
      "suspended": false,
      "reviews": [
        { "rating": 3, "reviewedAt": 1793617200000, "stateBefore": { "kind": "new" }, "stateAfter": { "kind": "learning" },
          "due": 1793617800000, "prevDue": null, "prevLastReview": null, "takenMs": 4200 }
      ]
    }
  }
}
```

- `state`: the card's scheduling state as BrainSpace stores it (`CardState` in `src/shared/scheduler/types.ts`).
- `rating`: 1 again, 2 hard, 3 good, 4 easy. Times are epoch milliseconds.

## Images

The images in `media/` are named by the first 32 hex digits of their SHA-256, plus their extension in lower case,
e.g. `6b7fa434f92a8b80aab02d9bf1a12e49.png`. Only images that a deck or card refers to are included, each once. On
import, an image whose name is taken by a different file is stored under another name, and the references to it are
changed.

## Importing and updates

- **A new deck** is added where the user chooses: at the top level or in one of their decks. If a deck of that name
  is there already, the new one is named `Name (2)`.
- **A deck imported before** is found by its `uid`, and the file updates it. Each imported deck and card remembers the
  hash of the content it was given (`origin` in the database). A deck also remembers the hash of what was stored
  (`base`), which can differ: a name taken here gets a number, and options the importer does not know are left out.
  Whether the receiver edited a deck is told by `base`.
  - A card whose content still matches its `origin` was not edited here: it takes the file's content.
  - A card edited here keeps the version here when the file brings no change to it.
  - A card changed both here and in the file is a **conflict**. The import keeps the version here unless the user
    chooses the file's.
  - The same rules apply to decks: name, description, icon, background, dashboard and options. A deck edited here
    keeps all of its own.
  - **Learning progress is never changed by an update.** Scheduling state, review history, suspension and leech tags
    stay as they are, and an updated card is not reset to new.
  - The deck stays where it is.
  - Cards in the file that are not here yet are added as new cards. New subdecks are added.
  - Cards that came with an earlier version and are no longer in the file are listed. The user chooses whether to
    delete them. Cards the user made themselves are never listed, and a `partial` file lists none.
- **Progress from the file** is taken over only if the user chooses it, and only for cards that have never been
  studied here.
- The import runs in batches and shows how far it is. If a batch fails, the batches before it are taken back, so a
  file is imported as a whole or not at all. Afterwards the whole import can be undone.

## Compatibility

- **Every later BrainSpace imports every earlier file.** Changes to the format only add fields; existing fields keep
  their meaning. If a change cannot be made that way, raise `version`, and make the importer convert the old form.
- **Older BrainSpace versions import newer files** as far as they understand them. They skip fields and entries they
  do not know, and the import dialog names them, instead of failing. A file they cannot import correctly raises
  `compatible`.
- `src/main/__tests__/fixtures/deck-files/` keeps a file of every format version (`v1.bsdeck`, …), and the tests import
  all of them. When the format changes, add a file of the new version there; never change or remove the old ones.
