# Notes in the card graph

## Goal

The card graph also shows the Markdown notes, next to the cards they are about, so that a topic gathers what the
user wrote and what they study. A note's `[[links]]` show as links between notes.

## Acceptance criteria

- [ ] A setting "Show notes" in the graph's side panel adds notes to the graph, or removes them. It is on by default.
      With it off, or with no notes, the graph is the same as before: same topics, ids, colors and places.
- [ ] Which notes are shown follows the graph's scope:
  - all decks: every note in the notes folder;
  - a folder or space (`graphFolder`): the notes in that folder and the folders below it (`isWithin`);
  - one deck: no notes.
- [ ] Notes are compared with the cards and with each other by the same method as the cards: by words, or by a
      plug-in's embeddings. They join topics and groups like cards. A note can make up a topic of its own with other
      notes, and a note like nothing else is a loose node, like a lone card.
- [ ] A `[[link]]` from one shown note to another adds a link between them, even when their text is not alike. A link
      to a note that does not exist, or is not shown, adds nothing. Two links between the same two notes are one link.
- [ ] Topic names come from both cards and notes. A note's Markdown syntax (headings, emphasis, list marks, link
      brackets, code fences, front matter, image paths) is never a topic word. The text a link shows is.
- [ ] Notes look different from cards in both views, in the light and the dark theme: a note is a small square in
      the Map and a node of its own color in the Brain. Hovering one shows the note's name.
- [ ] Clicking a note opens it (the `note` route), in Explore and in Practice. Studying a topic from a card studies
      only its cards. Practice never answers a note.
- [ ] The side panel's topic sizes and the toolbar count notes on their own: "N cards · M notes · K links".
- [ ] Topics keep their ids, colors and places between openings with notes in them. Editing a note keeps its topic
      when its text stays mostly the same. Renaming or moving a note keeps its topic too.
- [ ] Graph memory written before this change still reads: its card topics carry over.
- [ ] By meaning, a note is embedded once and embedded again only when its text changes, not when it is renamed or
      moved.
- [ ] Building the graph stays responsive with 7,000 cards and 1,000 notes: the main process keeps yielding, and
      notes are read once per build.
- [ ] Plug-in graph views receive notes as nodes with `kind: 'note'`, and `docs/help/plugins.md` and
      `src/shared/pluginUi.ts` describe it. Nodes without `kind` stay cards for plug-ins that do not know it.
- [ ] The help page `docs/help/card-graph.md` describes notes in the graph, the setting and what clicking a note does.

## Implementation notes

- **Node keys.** Today every node is a card with a numeric id (`CardGraphNode`, `CardGraphEdge` in
  `src/shared/api.ts`, `GraphCard` in `src/main/cardGraph.ts`). Add `kind: 'card' | 'note'` to nodes. A card keeps
  `id` and `deckId`; a note has `path` and `name` instead. Give every node a string `key` (`card:12`,
  `note:Bio/Cells.md`) and use it for edges and inside the build. Do not give notes made-up numeric ids: they would
  not survive a rename.
- **Reading notes** (`src/main/graphMethods.ts`, `src/main/notes.ts`): take the notes of the scope from
  `Notes.tree()` and `allNotes`, read each once, and turn the Markdown into plain text in a function of its own in
  `src/main/` (tested in Node, no Electrobun import). Pass the folder path of a `graphFolder` scope with the request;
  extend `GraphScope` or `GraphRequest` and sanitize it in `graphScope()` (`serviceHandlers.ts`).
- **Building** (`graphSteps` in `src/main/cardGraph.ts`): notes are documents next to the cards, ordered after them
  by path, so that the build stays deterministic. A note is much longer than a card: cap the words a note gives to
  TF-IDF (for example its 300 most frequent stems), so one long note does not set a topic's name alone. Note links
  (`linkTargets`, `linkedNote` in `src/shared/notes.ts`) are edges of similarity 1, merged with a kNN edge between
  the same two notes.
- **Memory** (`src/main/graphMemory.ts`): `topics` is keyed by node key. `readMemory` reads a bare number as a card
  key. `keepTopicIds` matches topics over all nodes. For renames and moves, key a note's memory entry by a hash of
  its text as well as its path, or move the entry where `Notes.rename` and `Notes.move` already update links; pick
  one and test it.
- **Embeddings** (`src/main/embeddings.ts`): the cache's primary key is `card_id INTEGER`. Add a table for notes
  keyed by the hash of their text and the method, so renames and moves keep the vector. Prune it with the card cache.
- **Views** (`src/renderer/src/graph/mapScene.ts`, `brainScene.ts`, `graphLayout.ts`, `brainLayout.ts`): add a note
  shape and a `--graph-note` and `--brain-note` color to `theme.css`, for both themes. The canvas cannot draw
  `lucide-react` icons; a plain shape is enough. Keep to Canvas 2D without `shadowBlur` or filters
  (specs/card-graph-views.md).
- **Page** (`src/renderer/src/views/CardGraph.tsx`): the setting is `graphNotes` (`useSetting`); the "Show notes"
  control is a shadcn `Switch` or `Checkbox` like the other toggles of the panel. A click on a note calls the app's
  `openNote(path)` instead of opening `CardStudy`.
- **Plug-ins** (`src/shared/pluginUi.ts`): add `kind` to the nodes of `PluginGraphData`, and correct its `method`
  doc, which says `words` where the id is `tfidf`.
- Tests: `cardGraph.test.ts` (notes join the cards' topics, links add edges, Markdown words stay out of names, order
  is stable), `graphMemory.test.ts` (old memory, note keys, a renamed note), `embeddings.test.ts`,
  `graphMethods.test.ts` (scopes), the scene tests, and `CardGraph.test.tsx` (the setting, a click opens the note).

## Out of scope

- The MCP tool `card_topics` (`Service.cardGraph()`): it keeps showing cards only.
- Making cards from notes, or links between a note and a card.
- Splitting a note into sections: a note is one node.
- PDFs and other files of the notes folder.
- Changing the notes page, the Markdown editor or how links are written.

## Open questions

- Should "Show notes" be on by default, or off until the user turns it on? This spec says on.
- Should a single deck's graph show the notes of the folder the deck is in? This spec shows none.
