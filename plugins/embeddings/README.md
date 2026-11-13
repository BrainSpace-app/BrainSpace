# Meaning (embedding plug-in)

An optional plug-in for the card graph: it compares cards by what they mean, with a multilingual Sentence-BERT
model, instead of by the words they share. It is not part of the app; see `specs/embedding-plugin.md`.

- Model: [`Xenova/paraphrase-multilingual-MiniLM-L12-v2`](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2)
  (Apache-2.0), int8, about 120 MB, 50+ languages including German and English. Downloaded into `models/` the first
  time the user picks it, after the app asked; embedding never uses the network.
- Runtime: [transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0) with ONNX Runtime (MIT).
- Size: about 65 MB for one system and processor, plus the model.

## Build and try it

```sh
node plugins/embeddings/build.mjs data/plugins/embeddings
```

builds it for this computer into `pnpm dev`'s data folder, where the app finds it: the card graph then offers
"Compare by › Meaning (Sentence-BERT)". Without an argument it builds into `build/plugins/embeddings`. Building
again into the same folder keeps a downloaded model.

## Protocol

`main.mjs` is run by the app's own Bun and answers JSON lines on stdin with JSON lines on stdout: `status`, `prepare`
(downloads the model, with progress) and `embed` (one normalized vector per text). See `src/main/plugins.ts`.

## Memory

It reads 128 tokens of a text and embeds one text at a time: at most about 650–760 MB while embedding, and it stops
a minute after the last request. `profile.mjs` measures it; the numbers and why: `docs/embedding-plugin-memory.md`.
