# Embedding plug-in

## Goal

The card graph can group cards by meaning rather than by shared words: with a Sentence-BERT model for text, and
later CLIP for images. Both come as an optional plug-in that the user installs from the app, so that the app itself
stays small (today about 100 MB; the model runtime alone would add 50–80 MB, a model another 90–120 MB). This is
the first plug-in and the start of the plug-in system on the roadmap (#9).

## Acceptance criteria

- [ ] The app without the plug-in is as large as before and works as before: the card graph uses TF-IDF.
- [ ] Settings › Plug-ins lists the embedding plug-in with its size, what it downloads and its licenses, and installs
      it into `<data dir>/plugins/<id>/` on request; it can be removed again, which deletes its folder and its
      cached embeddings.
- [ ] With the plug-in installed, the graph page offers "Words (TF-IDF)" and "Meaning (Sentence-BERT)"; the choice is
      kept in the settings. Without it, the choice is not shown.
- [ ] The first use downloads the model (about 120 MB) with visible progress, after the user agreed to it; card text
      never leaves the computer.
- [ ] Embeddings are cached per card, method and content (`<data dir>/embeddings.db`): opening the graph again only
      embeds new or changed cards. 7,000 cards take at most a few minutes the first time, with progress, and the app
      stays responsive meanwhile.
- [ ] A plug-in that is missing, broken or crashes never breaks the app: the graph falls back to TF-IDF with a notice.
- [ ] Tests cover the plug-in protocol (with a fake plug-in), the cache, and the graph with embeddings
      (`buildCardGraph(cards, options, embeddings)`, done).

## Implementation notes

- **A plug-in is a process, not code loaded into the app.** Like the native helpers (`helperPath`, `native/`), the
  app starts it as a child process: the app's own Bun runs `<plugin>/main.js`. This keeps native modules (ONNX
  Runtime) and model memory out of the main process, keeps the window responsive while it computes, and a crash only
  ends the plug-in.
- `plugin.json`: `id`, `name`, `version`, `main` (the script, inside the plug-in's folder) and `methods`
  (`{ id, label, input: "text", download }`, the download in bytes). The app lists methods from it without starting
  the plug-in.
- Protocol: JSON lines over stdin and stdout, one request per line with an id (see `src/main/plugins.ts`).
  - `{ id, op: "status", method }` → `{ id, result: { ready } }`: whether the model is there.
  - `{ id, op: "prepare", method }` → progress lines `{ id, progress: { done, total } }`, then `{ id, result: {} }`:
    downloads the model into `<plugin>/models` (transformers.js with `env.cacheDir`).
  - `{ id, op: "embed", method, texts }` → `{ id, result: { vectors } }` (base64 little-endian Float32, one per text).
  - Errors as `{ id, error }`; lines that are not JSON are ignored. A plug-in ends when its input closes. The host
    stops one that has been idle for 5 minutes, gives up on a request without an answer or progress for 2 minutes
    (and starts the plug-in afresh), and reports a crash with the plug-in's last lines on stderr.
- Done (with a fake plug-in in `src/main/__tests__/fixtures/plugins/fake-embeddings/`, run by Node in the tests):
  - `src/main/plugins.ts`: finding installed plug-ins, starting them on demand, the protocol.
  - `src/main/embeddings.ts`: the cache (`<data dir>/embeddings.db`, per card, method and a hash of the text) and
    embedding cards in batches of 64.
  - `src/main/graphMethods.ts`: the methods (words, and those of installed plug-ins as `<plug-in id>/<method id>`),
    the graph with a method, and falling back to words with a notice.
  - The graph page: "Compare by" when a plug-in is installed, asking before a download, progress, kept in the
    `graphMethod` setting.
- The plug-in (its own package, e.g. `plugins/embeddings/`): transformers.js (Apache-2.0) with ONNX Runtime (MIT),
  model `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (Apache-2.0, int8, ~118 MB, German and English). Built per
  platform with only that platform's ONNX Runtime.
- Install: a download per platform from the project's GitHub releases, checked against a SHA-256 from a list
  shipped with the app version, so that the app only installs builds it knows.
- CLIP later, in the same plug-in: OpenCLIP from LAION (MIT) for images; OpenAI's CLIP model card puts deployed use
  out of scope, so not that one. Its text side is English only: text stays with Sentence-BERT.

- The real plug-in: `plugins/embeddings/` (README there), built per system by its `build.mjs`, about 65 MB plus the
  model (~130 MB on disk). Checked in the app's Bun on a copy of a real collection (7,258 cards): the model downloads
  in about 13 s; embedding all cards the first time takes about 100 s in the plug-in process, afterwards the cache
  answers in 0.1 s. Comparing all 7,258 cards by their embeddings (`src/main/similarity.ts`, no dependencies)
  takes about 0.7 s: four cards against four at a time (3 s in one thread, from 10 s one pair at a time, the same
  scores to the last bit), split over worker threads that run the comparing function's own source, so no worker
  file is bundled. The main process is busy for at most a few milliseconds at a stretch. Below 1,500 cards it
  compares in the main process, pausing every 25 ms; a deck takes milliseconds. By meaning, topics are fewer and larger than by words (a 160-card deck: 15 topics instead of 38).

- Cleaning up: after each card graph, the embeddings of cards that are gone and of methods no installed plug-in has
  are forgotten (`EmbeddingCache.prune`; while a plug-in folder has a problem, its methods' embeddings are kept), and
  the file is compacted when that frees 500 or more. What the graph remembers of decks that are gone
  (`graph_memory`) is forgotten when a graph is next made, not on deleting (that can be undone).
- A newer graph request stops the one being worked on (`GraphMethods.graph`, rejecting with `GraphReplaced`):
  between batches of cards, at once while waiting for a batch (the plug-in finishes it, unheard), and its comparing
  threads; the window ignores the error of a load it no longer waits for (`useLoad`).

- Memory (measured with a copy of a real collection, 7,258 cards; the full report: docs/embedding-plugin-memory.md):
  the plug-in read up to 512 tokens and embedded 64
  texts at once, and grew to about 3 GB. Now it reads 128 tokens, as the model was trained (its max_seq_length),
  and one text at a time: at most about 760 MB (the multilingual tokenizer alone holds about 210 MB, the model
  125 MB), and all cards take 46 s instead of about 100 s. One at a time also makes a card's vector the same every
  time (the int8 model scales its numbers by the whole batch). The plug-in's version is part of the cache's key, so a
  new version embeds anew and the old embeddings are forgotten; and it stops after a minute without requests (it
  was five). The main process: comparing all cards by meaning peaks at about 180 MB for a moment, by words at about
  130 MB, and nothing stays held afterwards (the comparing threads are gone within 0.1 s). The graph page: a JS heap
  of 11 MB for a deck, 17 MB for all decks, plus its canvases (see specs/card-graph.md).

## Still to do

- Installing and removing plug-ins from Settings (until then: `node plugins/embeddings/build.mjs data/plugins/embeddings`
  for `pnpm dev`, or copy a built plug-in's folder into `<data dir>/plugins/`).
- Building the plug-in for each system in CI and publishing it with the releases.

## Open decisions

- Where plug-in builds are hosted and how they are trusted (the GitHub releases with checksums in the app, as above,
  or signed builds).
- Whether "Plug-ins" in Settings is a general plug-in manager from the start, or only this plug-in for now.

## Out of scope

- Plug-ins that change the window or add features other than embeddings.
- CLIP and image embeddings (next step, same protocol).
- Using embeddings for anything but the card graph (e.g. tag suggestions).
