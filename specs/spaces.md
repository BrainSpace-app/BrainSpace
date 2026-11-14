# Spaces

Copy of the design: https://claude.ai/artifact/1eY8fLN58i1LynPtqVsXRJ (boards "All spaces", "Space", "Notes", "Study").

## Goal

A student organises everything for one subject in a space. The app opens on a list of spaces, and each space is a
dashboard with one tree that holds that subject's decks and notes. Text and buttons are large and plainly labelled
so the app is easy for young and old users.

## Data shape

A new table, created by the next schema migration in `src/main/db.ts` (after the current `user_version`):

```sql
CREATE TABLE spaces (
  id           INTEGER PRIMARY KEY,
  name         TEXT    NOT NULL,
  color        TEXT    NOT NULL,          -- one of SPACE_COLORS
  exam_date    TEXT,                      -- ISO date 'YYYY-MM-DD', or NULL
  notes_folder TEXT    NOT NULL,          -- folder in the notes folder that holds the space's notes
  position     INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
ALTER TABLE decks ADD COLUMN space_id INTEGER REFERENCES spaces(id);
```

- Only top-level decks carry `space_id`; subdecks belong to their top-level deck's space.
- Migration: every existing top-level deck becomes a space of the same name (colors from `SPACE_COLORS` in turn,
  `notes_folder` = the deck name, made safe for the file system). Existing notes stay where they are.
- `src/shared/api.ts`: `SpaceInfo { id, name, color, examDate: string | null, notesFolder, position, deckIds,
  counts: Counts, progress: CardProgress, total, noteCount }`, built from the existing deck totals.
  API: `spaces()`, `createSpace(name)` (creates its notes folder), `updateSpace(id, patch)`, `deleteSpace(id)`
  (asks first in the UI; deletes the space row only, its decks move to no space), `moveDeckToSpace(deckId, spaceId)`.
  `createDeck` with a null parent inside a space sets `space_id`.
- The tree of a space is a typed union in `src/shared/spaces.ts`, built by a pure function with tests:
  `type SpaceNode = { kind: 'deck'; deck: DeckInfo; children: SpaceNode[] } | { kind: 'folder'; entry: NoteFolder;
  children: SpaceNode[] } | { kind: 'note'; entry: NoteFile }`. Root children: the space's decks, then the entries
  of its notes folder.
- Decks and notes outside any space are listed in an "Not in a space" group on the start screen so nothing is hidden.

## Acceptance criteria

- [ ] The app opens on **Your spaces**: header with search across spaces and Settings, a "Continue where you stopped"
      banner (the space with most cards due, with "Start studying"), one tile per space (initials badge in its color,
      name, deck/note counts, "Learned" percent bar, "N cards to review" or "All done for today"), and a "New space" tile.
- [ ] Opening a space shows a left sidebar ("‹ All spaces", space badge, name, exam countdown if set, "Search this
      space", Overview, and a **Contents** tree with "+ Add" for deck, note, folder) and a dashboard:
      Today (cards to review, estimate, Start studying), Exam countdown (only when an exam date is set; date can be
      set from the widget), Continue reading (last note opened in this space), Topics (one row per top-level deck:
      counts, mastery bar, cards due, Study button), Recently changed notes.
- [ ] Tree rows show a type icon (deck, folder, note), expand/collapse with the chevron and the keyboard, show the due
      count on decks, and open the deck dashboard or the note in the main area. Breadcrumbs read
      "All spaces / Space / … / Item".
- [ ] The note editor and the study session open inside the space layout and their breadcrumb starts at the space.
      Study keeps its current behavior; the card and the rating buttons never overlap.
- [ ] There is no Connections/graph view and no link to one.
- [ ] Base text 15px, primary buttons 40–48px tall with text labels, focus rings visible, colors from the design
      tokens (canvas #0F1117, surface #151922, border #242A37, text #E9ECF2, muted #A3AABB, accent #EF7D5F).
      Light mode keeps working through the existing appearance setting.
- [ ] New UI pieces are shadcn components ported the same way as `components/shadcn/button.tsx`: Radix (`radix-ui`)
      + CSS modules in `css/<name>.module.css`, no Tailwind, no `cn()`, no class-variance helpers. Needed at least:
      card, badge, progress, input, separator, breadcrumb, collapsible.
- [ ] Tests: migration from the current schema (decks become spaces), the space tree builder, the space API.
- [ ] `pnpm typecheck`, `pnpm test` and `pnpm lint` pass.

## Out of scope

- The graph / connections view.
- Slides and files as item types.
- The scheduler, card editor and assistant internals.
