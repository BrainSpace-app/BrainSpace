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

builds it for this computer into `pnpm dev`'s data folder, where the app finds it (with **Developer mode** on in the
plug-in manager, else it asks first): the card graph then offers
"Compare by › Meaning (Sentence-BERT)". Without an argument it builds into `build/plugins/embeddings`. Building
again into the same folder keeps a downloaded model.

## Protocol

`main.mjs` is run by the app's own Bun and answers JSON lines on stdin with JSON lines on stdout: `status`, `prepare`
(downloads the model, with progress) and `embed` (one normalized vector per text). See `src/main/plugins.ts`.

## Memory and speed

Measured on an M1 Pro with a collection of 7,258 cards:

| | |
|---|---|
| While embedding, at most | about 760 MB (the multilingual tokenizer alone about 210 MB, the model 125 MB) |
| Embedding all cards the first time | 46 s; afterwards they come from the app's cache |
| Without requests | it stops after a minute |

It reads at most 128 tokens of a text, as the model was trained; with 512 it grew to about 3 GB. And it embeds one
text at a time: the int8 model scales its numbers by the whole batch, so in a batch a card's vector would depend on
the cards beside it. Alone, a card always gets the same vector, and it is as fast.

To measure again (the model downloaded; `texts.json` a JSON array of card texts):

```sh
node plugins/embeddings/profile.mjs build/plugins/embeddings texts.json --runtime <the app's bun>
```
