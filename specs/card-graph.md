# Card graph

## Goal

A map of a deck's cards (or all cards) in which similar cards sit close together and are linked, grouped into
topics. It shows how the material hangs together, and the topics are the base for later features: suggested tags
and study schedules by topic across decks. This first step is the technique; the design comes later.

## Acceptance criteria

- [ ] `cardGraph(deckId | null)` returns the cards of the deck (with subdecks) or of all decks as nodes, edges
      between similar cards with their similarity (0–1), and topics: groups of cards with a few words that name them.
- [ ] Similarity works offline and without any account: it is computed from the cards' own text (front, back,
      tags), with markup, images, entities and common German and English words left out.
- [ ] Each card links to at most a few of its most similar cards, and only above a minimum similarity, so the graph
      stays readable; a card with nothing similar is a node without edges.
- [ ] The result is the same for the same cards (no randomness), so topics do not change between openings.
- [ ] 7,000 cards take well under a second in the main process.
- [ ] A plain page shows the graph (force layout on a canvas, colored by topic, topic names listed and drawn over
      their groups without overlapping); it opens from a deck's ⋯ menu and from "All decks".
- [ ] Clicking a card shows it like in a study session (question, then answer), then the other cards of its topic;
      Edit opens the card editor.
- [ ] A switch on the graph page chooses Explore (the default: nothing is recorded) or Practice: each card is answered
      with Again, Hard, Good or Easy, with the intervals studying would show, and scheduled as studying does, also
      when it was not due yet. The round ends after every card of the topic was answered.
- [ ] Tests cover tokenizing, the similarity, the edges and the topics.

## Implementation notes

- `src/main/cardGraph.ts`: pure, no Electrobun import, so the Node tests can use it.
  - Text: `plainText` from `src/main/dialog.ts`, then words of letters and digits (Unicode), lower case, at least
    3 characters, no stop words, no pure numbers. Tags count as words.
  - TF-IDF with log-scaled term frequency, vectors normalized to length 1, cosine similarity by an inverted index
    (only pairs that share a word are compared). Words in only one card or in more than a large share of the cards
    are dropped: they cannot link cards or link everything.
  - Edges: each card's top `k` neighbours above `minSimilarity`, merged into undirected edges.
  - Topics and groups (`src/main/leiden.ts`): the Leiden algorithm, deterministic, with the Constant Potts Model, so
    topics come out alike in size for a deck and for all decks (modularity made topics of 40 cards in a deck and of
    430 in all decks). Topics: communities of at least two cards at the chosen resolution ("Topic size" on the page:
    large 0.008, medium 0.02, small 0.05: topics of about 20, 13 and 8 cards). Groups: the topics' graph (links
    summed, each topic weighed by its cards) at a quarter of that resolution; a group holds at least two topics. On
    a real collection by meaning: 450 topics in 138 groups for all decks, 18 topics in 3 groups for one deck, with
    higher modularity than the label propagation before (0.68 against 0.63) and 7 topics of two cards instead of 52.
    Cards without edges have no topic.
  - Names: class-based TF-IDF (as BERTopic): each topic against the other topics, each group against the other
    groups; a word weighs by its share of the class's words times log(1 + average class words / cards with the
    word). A word counts once per card and needs two of the class's cards; words in more than 10 % of all cards are
    left out (like "java" in a Java deck), and words that 15 % of the class's cards have come first. More stop words
    for task words ("erläutere", "nenne", "vorteile") and numbers. Words of a course's structure, alone or numbered
    ("Vorlesung3", "chapter", "Blatt07", often Anki tags), long hex ids (image files) and ordinals, measurements and
    sizes ("1st", "100m", "16x16") are no words at all, for names or links.
  - Ignored words: the user's own list (e.g. course names or abbreviations), "Ignored words…" on the page: add
    several at once, search, change and remove them, saved with Save (setting `graphIgnoredWords`, sent with each
    `cardGraph` request). They are left out like stop words, by stem ("Vorlesung" also "Vorlesungen").
  - Word forms: a light German and English stemmer (`stem`), no dependency: plural and inflection endings
    ("Robotern", "deadlocks", "Elemente", "implementiert", "merged", "gpus"), then a doubled last letter. Words are
    compared and counted by their stems, for links (by words) and names, and named in the form a topic's cards use
    most. On all decks by meaning, names with two forms of one word went from 21 to 7, and those left are other
    words ("tree, treemap", "cmy, cmyk"); "threads, thread" and "interfaces, implementiert" are gone. On all decks by meaning, 105 words name more than
    one topic instead of 252, e.g. "scheduling, monotonic, deadline" instead of "scheduling, task, tasks".
- `Service.cardGraph`, the `cards:graph` handler, `window.api.cardGraph`.
- The page: `src/renderer/src/views/CardGraph.tsx` with `d3-force` for the layout, styles in
  `css/CardGraph.module.css`. Links within a topic pull hard, links between topics only a little, and a topic
  force pulls each card toward its topic's middle, so that topics show as groups.
- Levels, like a map (`src/renderer/src/graphLayout.ts`): each topic is a disc, its area by its cards, laid out
  once by a force layout of the topics (links between topics pull, discs do not overlap, a group's topics stay
  together). Topics without links to other topics form an island to the right, and the cards without a topic one
  more disc beside it. The links between two topics are one strand while both are discs, as wide as the square
  root of its links; like the roads of a map, only the 200 strongest strands in view are drawn, at any zoom (and
  all of a chosen topic). The topics' layout runs a few milliseconds per frame, so the window stays responsive while
  a large graph is laid out (all 7,258 cards: about 0.6 s). A disc opens into its
  cards (laid out inside it the first time) once it is about 40 px in radius on screen and its cards are big enough
  to see; the single links between two topics show once both are open and in view, else they stay a strand. Only
  what is in view is drawn. Clicking a disc, or a topic in the list, glides to it.
- Groups are the third level: zoomed far out, each group is a soft area under its discs with its name, and the
  links between two groups one strand; as a group's radius on screen grows past a share of the view's shorter side
  it opens: the topics' names and strands show instead. A share of the view, not pixels, so that it is the same in a
  large window; and a share that grows with the graph: 5–10 % up to 30 topics (a deck shows its topics at once),
  18–30 % from 300 (all decks stay linked group to group for long while zooming in), by the logarithm in between.
  Clicking a closed group glides to it.
- Drawing: at most once a frame, onto a layer a fifth of the view larger on each side; panning only moves that
  layer (about 1 ms a frame) until it leaves the margin, zooming and the like draw it anew. Drawing thousands of
  shapes on every pointer move made panning the whole graph lag in the app's WebKit.
- Bundled links (`src/renderer/src/edgeBundles.ts`, on by default, "Bundle links" on the page): hierarchical edge
  bundling with cards, topics and groups of topics. Strands between groups run through both groups' middles, and single links also through
  their topics' middles, so links between the same parts of the graph run together. With a topic chosen, its
  strands to other topics stay visible.
- Stability (`src/main/graphMemory.ts`, table `graph_memory` by deck and method): the topics are computed anew
  each time, then each takes the id (and so the color) of the old topic it mostly is: at least half of either's
  cards in both, largest overlaps first; the rest get ids never used before. The window remembers where it laid the
  discs (`saveGraphPositions`) and starts from there: remembered discs are pinned while new topics find a place
  among the topics they are linked to, then only overlaps are pushed apart. On a real collection (7,258 cards,
  101 removed), 95 % of the cards keep their topic id (6 % without this), and 90 % of the discs move less than half
  a disc (a new layout moves them by hundreds). "Rearrange" lays the topics out anew, each time in another
  arrangement (the groups start in another order), which is then remembered.

## Out of scope

- Embeddings or AI-based similarity (can replace the vectors later behind the same result type).
- Creating tags or schedules from topics.
- The final design of the page.
- Storing the graph itself: it is computed when the page opens (only its topics' ids and places are remembered).

## Later

Mostly how it looks; in no particular order.

- [ ] A loading animation while the cards are compared: a brain, instead of the plain "Comparing cards…".
- [ ] Moving discs and cards with the mouse (dragging), and the graph keeping them where they were put.
- [ ] More views, e.g. all topic names on a circle with the links spanning across its inside (a chord diagram).
- [ ] A nicer look: cards as small brains or parts of one, the whole graph as one large brain?
- [ ] Making the card graph easier to find in the app (now only in a deck's ⋯ menu and "All decks").
- [ ] Showing how much extra space it takes: the embedding cache (`embeddings.db`), installed plug-ins and their
      models, e.g. in Settings, with a way to free it.

Technical, from the review of the first version:

- [ ] Caching the finished graph per deck and method (keyed by a hash of the cards' text), so it opens at once.
- [x] One hierarchy (Leiden) for groups, topics and cards, instead of label propagation plus a Louvain step: fewer
      tiny topics, and groups as a third zoom level.
- [x] Topic names by c-TF-IDF (the words that set a topic apart from the others).
- [x] Mutual nearest neighbours against "hub" cards with embeddings: tried and left out. Hubs exist (one card had 33
      links), and mutual neighbours remove them (at most 14), but with topics of the same size the topics were no
      better: cards within a topic as similar (mean 0.497 against 0.502), as many in their topic's main deck (77.6 %
      against 77.9 %). Leiden with CPM is not misled by them.
- [ ] Near-duplicates (similarity above about 0.95): mark them and offer to merge.
