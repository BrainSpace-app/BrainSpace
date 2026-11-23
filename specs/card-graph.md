# Card graph

## Goal

A map of a deck's cards (or of all cards) on which similar cards are grouped into topics, and topics into groups, so
that topics shared by several decks show (CV1 and CV2 both cover optical flow). The topics are the base for later
features such as tags and study schedules by topic.

## Acceptance criteria

- [ ] The page opens from a deck's ⋯ menu and from All decks, and shows named topics and groups.
- [ ] Cards are compared by their words (built in, offline), or by meaning with an embedding plug-in
      (specs/embedding-plugin.md); without a plug-in, the app works as before.
- [ ] The same cards give the same topics; topics keep their ids, colors and places between openings.
- [ ] Zooming goes from groups to topics to cards; panning stays smooth with 7,000 cards.
- [ ] Clicking a card studies it and the rest of its topic: Explore records nothing, Practice answers and schedules
      as studying does.
- [ ] The user can choose the topic size, leave out words (e.g. course names) and lay the graph out anew.

## Implementation notes

- `src/main/cardGraph.ts` (no Electrobun import, tested in Node): each card links to its five nearest.
  - By words: TF-IDF over the cards' plain text and tags, with a light German and English stemmer. Stop words, words
    of a course's structure ("Vorlesung3", "chapter"), ids, numbers and the user's ignored words are left out.
  - By meaning: cosine similarity of the plug-in's embeddings, compared in worker threads (`similarity.ts`).
  - Topics and groups: the Leiden algorithm (`leiden.ts`), deterministic, with the Constant Potts Model so topics
    come out alike in size for a deck and for all decks. Groups are the topics' communities at a quarter of the
    resolution, or coarser where that leaves more than about 1.5 × √(topics) groups and lone topics: a few large
    groups read better than many of two or three topics. Names: class-based TF-IDF, each topic against the others.
- `src/main/graphMemory.ts` (table `graph_memory`, by deck and method): a new topic takes the id of the old topic it
  mostly is; the window remembers where the discs lay and starts from there.
- The page (`views/CardGraph.tsx`, `graphLayout.ts`, `edgeBundles.ts`): topics are discs laid out once with
  `d3-force`; groups are areas around them. A group or disc opens as it grows on screen, the links between two
  closed ones are one strand, and only the strongest strands in view are drawn. Panning moves a drawn layer.
- Measured on a collection of 7,258 cards: under a second by words or by meaning (cards already embedded).

## Out of scope

- Creating tags or schedules from topics.
- The page's design, its views and the brain: specs/card-graph-views.md.
- Storing the graph: it is computed when the page opens (only topic ids and places are remembered).
