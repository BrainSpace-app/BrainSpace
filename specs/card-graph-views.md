# Card graph: views, and the graph as a brain

## Goal

The card graph gets its design: a playful view that shows the graph as one brain, a switch between it and the map
of discs (with room for more views), and handling that stays smooth with all decks' cards without keeping the
computer busy.

## Acceptance criteria

- [ ] A switch over the graph changes between the views, Brain first, then Map; the choice is kept. Each view keeps
      its own layout and remembered places (rows stored before are the map's).
- [ ] The brain: a side view with cerebrum, cerebellum and stem. A group of topics is a lobe, a topic a fold of its
      lobe, a card a neuron; the cards like no other are the cerebellum. Lobes open into folds and folds into neurons
      as they grow on screen, as in the map. The lobes fill the cerebrum, every topic's cards lie in its own cell,
      and a lobe is one piece. Far out, the cerebrum is furrowed all over like a walnut and the cerebellum in fine
      bows; the furrows give way to the lobes' and folds' winding borders as one zooms in.
- [ ] Lobes are colored by where they lie, in five regions; light and dark themes have their own colors. The list
      of topics shows the colors of the view in front.
- [ ] Each deck's brain can be told from another's: its five regions in hues around the deck's own, which comes from
      the deck's icon, else its nearest parent deck's icon, else is spread among its sibling decks; and its own
      pattern of furrows. A deck with subdecks, and all decks, color each lobe near the hue of the subdeck (the
      top-level deck) that holds most of its cards.
- [ ] The same graph gives the same brain; from remembered places the topics stay where they were, and new ones
      find room. Rearrange lays out the view in front anew.
- [ ] Zooming a graph too large to draw each frame shows the drawn picture scaled and draws it anew when the zooming
      stops. The picture's memory stays below a cap. Nothing runs while nothing changes and nothing moves.
- [ ] Zoom by wheel, pinch, the toolbar's buttons and `+` `-`; `0` and a button show all; the arrows pan.
- [ ] In the brain, impulses travel along the strongest links in view; what the pointer is over lights up; a click
      ripples; choosing a topic sends impulses to the topics it is linked to. At most 30 times a second and 24
      impulses, half of both behind another window, none while the window is hidden, with "reduce motion", or with
      "Animate" off.
- [ ] "Glow by memory": a card is drawn by the probability of recalling it now (FSRS), a card not studied as a ring.
      Folds and lobes are glassy while none of their cards were studied, keep some color by how many were (even if
      forgotten since), and are fully colored as their cards are remembered. The cards answered in the last three
      days sparkle, and their folds light up and breathe; steady with "reduce motion" or "Animate" off. It follows
      answers given from the graph.
- [ ] Holding the pointer on a topic, or alt-dragging it, moves it: a disc or a closed group in the map; a lobe, or
      a topic within its lobe, in the brain. What it is put onto makes room, and the place is remembered.
- [ ] While the graph is made or laid out, a brain draws itself, filled as far as the work is done when that is known.
- [ ] The graph opens from a "Card graph" row in the sidebar (all decks) and a "Graph" button on each dashboard.

## Implementation notes

- `src/renderer/src/graph/`: `stage.ts` owns the canvas, the camera and the pointer for whichever scene it shows;
  a view (`scene.ts`) lays the graph out and gives a scene that draws itself and says what lies at a point.
  `registry.ts` lists the views: a new one is a file with a `GraphView` and an entry there. `camera.ts`,
  `powerCells.ts`, `brainOutline.ts`, `brainLayout.ts` and `pulses.ts` are pure and tested in Node.
- Brain layout: each lobe's topics among themselves, then the lobes as circles inside the cerebrum's outline (a
  distance field keeps them in), which is scaled to what they need; then a power diagram divides the cerebrum
  among the lobes and each lobe among its topics, so a disc always lies in its cell. A topic keeps room around it
  that grows with its radius (0.6 of it, plus a little), to its neighbours and to its lobe's border, so that topics
  stand at least 1.5 times their radii apart and their names have room. `graphLayout.ts` shares
  `prepare` and `finish` with it, and `layoutCards`, `openness` and `groupOpenness` are used as they are. The stem
  grows and shrinks with the cerebellum, about where it hangs on the cerebrum, so that the neck stays together.
- Remembered places come back exactly: a lobe is turned and its circle laid around its topics before the lobes are
  kept apart, a remembered lobe keeps its topics as they were, a brain that had to grow grows as much again before
  they are put back (how much, the room between a lobe's closest topics tells), and a lobe put down where the others
  cannot make room moves itself as far as it must. Places from a layout with less room than now (a brain that would
  have to grow by more than 30 %), and a lobe whose topics lie far apart (they were in other lobes before), are laid
  out anew about where they were, without growing the brain for them.
- Canvas 2D only, no new dependency: the window is the system's webview, on Linux often without a GPU. No
  `shadowBlur`, filters or gradients made per frame. What moves is drawn on a second canvas at one pixel per CSS
  pixel, only where something is.
- The furrows (`sulci.ts`): the borders between cells wind, worked out from the same end for both cells so that they
  meet; over the cerebrum, the zero lines of a sum of waves running every way, lit from the upper left as a relief,
  are made into a picture once and drawn scaled, about 0.1 s for all decks' cards. Their spacing follows the brain,
  not the number of topics.
- The brain's colors are the `--brain-*` custom properties in `styles.css`, for light and dark; with a deck, the hues
  come from `graph/deckLook.ts` and only saturation and lightness from there. An icon's hue is read by drawing the
  emoji on a small canvas: the circular mean of its pixels' hues, weighted by chroma, unless it is all but grey.
- `src/main/strength.ts`: a card's strength from its memory state and the time since its last answer, with its
  deck's FSRS parameters; `cards:strengths` gives them by card id, apart from the graph, and `cards:recent` when
  each card answered in the last three days was last answered.
- Measured on 7,258 cards (742 topics in 255 groups, by words): the brain's layout 0.6 s (the map's 0.4 s), and
  0.04 s for a deck of 1,000 cards; drawing the map's picture takes about half as long as before (3 to 6 ms of
  script). With fewer, larger groups (734 topics in 21 groups and 20 lone topics) the brain's layout takes 0.2 s.
- Between lobes, which are few and large, at most 16 strands are drawn, at most 3 pixels wide.

## Out of scope

- How topics and groups are found (specs/card-graph.md).
- Moving single cards by hand.
- Still open from the notes of the first version: more views, e.g. the topic names on a circle with the links
  across its inside (a chord diagram); keeping the finished graph per deck and method, so that it opens at once;
  marking near-duplicate cards (similarity above about 0.95) and offering to merge them; showing in Settings how
  much space the embeddings and plug-ins take, with a way to free it.
