# Embedding plug-in

## Goal

The card graph can compare cards by meaning, not only by shared words, with a multilingual Sentence-BERT model. It
comes as an optional plug-in, so that the app itself stays as small as it is: a first, narrow step towards the plug-in
system (#9).

## Acceptance criteria

- [ ] Without the plug-in, the app is as large as before and works as before (the graph compares by words).
- [ ] With it, the graph page offers "Compare by › Meaning (Sentence-BERT)"; the choice is kept.
- [ ] The model (about 120 MB) is downloaded only after the user agreed, with progress; card text never leaves the
      computer.
- [ ] Embeddings are cached per card, text and plug-in version: opening the graph again embeds only new or changed
      cards, and the window stays responsive meanwhile.
- [ ] A missing, broken, crashing or hanging plug-in never breaks the app: the graph falls back to words with a notice.

## Implementation notes

- A plug-in is a process, not code in the app: the app's own Bun runs `<data dir>/plugins/<id>/main.mjs`
  (`src/main/plugins.ts`). Native modules and the model's memory stay out of the main process, and a crash only ends
  the plug-in. `plugin.json` names it and its methods (`{ id, label, input: "text", download }`).
- Protocol: JSON lines over stdin and stdout, each request with an id: `status` (is the model there), `prepare`
  (download it, with progress lines), `embed` (base64 Float32 vectors, one per text); errors as `{ id, error }`. The
  host stops a plug-in a minute after its last request and gives up on one that answers nothing for two minutes.
- `src/main/embeddings.ts`: the cache in `<data dir>/embeddings.db`, keyed by card, `<plug-in>/<method>@<version>`
  and a hash of the text; embeddings of deleted cards and removed plug-ins are forgotten after each graph.
- `src/main/graphMethods.ts`: the methods on offer, falling back to words, and a newer request stopping an older one
  (also its comparing threads).
- `plugins/embeddings/`: the plug-in itself, transformers.js (Apache-2.0) and ONNX Runtime (MIT) with
  `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (Apache-2.0, int8). Built per system by its `build.mjs` (about
  65 MB plus the model); its README has how to build, try and measure it.

## Still to do

- Installing and removing plug-ins from Settings (for now: build it into `data/plugins/embeddings` for `pnpm dev`).
- Building the plug-in per system in CI and publishing it with checksums.

## Out of scope

- A general plug-in manager, and plug-ins that change other parts of the app (#9).
- Images (CLIP). Search by meaning for assistants uses the same embeddings: see specs/semantic-search.md.
