# Memory profile: the "Meaning" embedding plug-in

How much memory and time the Sentence-BERT plug-in (`plugins/embeddings/`) and the card graph take, what was
changed after measuring, and how to measure again. Measured on 13 November 2026.

## Summary

| | Before (plug-in 0.1.0) | After (plug-in 0.2.0) |
|---|---|---|
| Plug-in process while embedding, at its peak | about 3 GB | about 650–760 MB |
| Embedding all 7,258 cards | about 100 s | 46 s |
| Plug-in kept running without requests | 5 minutes | 1 minute |
| A card's vector | depended on the other cards in its batch | always the same |
| Plug-in ending when the app quits | crashed in Bun (and macOS wrote a crash report) | ends cleanly |

The main process and the window keep nothing after a graph is made; their peaks are short (see below). The plug-in
runs only while cards are embedded: opening the graph with every card in the cache does not load the model.

## Setup

- Apple M1 Pro (10 cores), 16 GB, macOS 26.6.2; the app's Bun 1.4.4.
- Plug-in: transformers.js 3.7.5, ONNX Runtime (onnxruntime-node) 1.21.0, model
  `Xenova/paraphrase-multilingual-MiniLM-L12-v2`, int8 (`model_quantized.onnx`, 118 MB, tokenizer 17 MB).
- A copy of a real collection: 7,258 cards (7,223 with text). For comparing settings, a sample of 600 card texts
  (every 12th card): 189 characters on average, the longest 2,000 (the most `embeddingText` sends).
- Memory is the resident set of the process (`ps`), sampled every 100 ms. "At rest" is a second after the work, with
  garbage collected.

## What made the plug-in large

The plug-in let transformers.js read up to 512 tokens of a text, and the app sends 64 texts per request. The model
was trained on 128 tokens (Sentence-Transformers' `max_seq_length` for it), and attention needs memory with the square
of the length; ONNX Runtime keeps the memory it took. Each setting below in a fresh process, 600 texts:

| Setting | Peak | Time |
|---|---|---|
| up to 512 tokens, 64 texts at once (0.1.0) | 2,967 MB | 14.9 s |
| up to 512 tokens, 16 texts at once, no memory arena | 2,012 MB | 7.1 s |
| 128 tokens, 64 texts at once | 991 MB | 4.7 s |
| 128 tokens, 16 texts at once | 851 MB | 3.8 s |
| 128 tokens, 16 texts, no memory arena (`enableCpuMemArena: false`) | 879 MB | 3.9 s |
| 128 tokens, 16 texts, 4 compute threads | 781 MB | 4.4 s |
| 128 tokens, 8 texts at once | 796 MB | 3.4 s |
| 128 tokens, 4 texts at once | 781 MB | 3.3 s |
| **128 tokens, one text at a time (0.2.0)** | **816–842 MB** | **3.1–3.5 s** |

Without the memory arena or with fewer threads, nothing worth having changes. 128 tokens is the large step; one text
at a time costs no time and was chosen for the next reason.

## A card's vector depended on its batch

The int8 model scales its numbers by everything in a batch, so in a batch a text's vector depends on the other texts
in it. Embedded with 16 texts at once against one at a time, the same texts' vectors had a cosine similarity of
0.993 on average, 0.979 at the lowest. Changing both the length (512 → 128 tokens) and the batch changed almost every
vector a little (526 of 600; 0.983 on average, 0.531 for the most changed, a long text).

Embedded one at a time, the same text gets exactly the same vector, every time and in any batch the app sends: the
cache keeps the same vector a card would get again.

Since 0.2.0 embeds otherwise, the cache keys embeddings by the plug-in's version (`<plug-in>/<method>@<version>`): a new
version embeds anew, and the old version's embeddings are forgotten (`EmbeddingCache.prune`). On the real collection:
7,223 embeddings replaced, 467 topics instead of 450 (all decks, by meaning, medium topic size), with the same kind
of names.

## Where the plug-in's memory goes

With the model loaded (0.2.0), in separate steps:

| Step | Resident |
|---|---|
| Bun alone | 4 MB |
| transformers.js loaded | 28 MB |
| + tokenizer (250,000 word pieces for 50+ languages, as JS objects: 175 MB of heap) | 235 MB |
| + ONNX model | 361 MB |
| pipeline loaded, at rest | 520–710 MB |
| after embedding, at rest | 540–630 MB |
| peak (loading: the tokenizer's JSON and the model file are copied once) | 650–760 MB |

The resident size at rest varies between runs by how much freed memory the system has taken back. Fewer compute
threads (4 or 2 instead of all) leave it about the same and are slower.

## The plug-in crashed when the app quit

When the app quits, it closes the plug-in's input and the plug-in exited with `process.exit`. That runs ONNX Runtime's
C++ teardown, which aborts in Bun (`__cxa_finalize_ranges` → `std::terminate` → SIGABRT): a crash, and a crash report
in `~/Library/Logs/DiagnosticReports`, each time. Stopped by the app with SIGTERM (after a minute without requests), it
ended cleanly. Since 0.2.0 it ends itself with SIGTERM too: no crash, no report.

## The main process and the window

Measured in the app's Bun with the same collection (main process) and in the graph page (window, Chromium):

| | |
|---|---|
| Main process with the collection open | about 15 MB |
| Making the graph of all decks by words | peak +107 MB (loading the cards +13 MB), for a few hundred ms |
| Making it by meaning (comparing in 9 threads) | peak about 180 MB; held afterwards: nothing (the threads end within 0.1 s) |
| The graph page, JS heap | 11 MB for a deck (160 cards), 17 MB for all decks |
| Its canvases | the view, and the drawn scene a fifth larger on each side for panning: about 24 + 47 MB for a large window on a Retina screen; the scene's memory is given back when the page closes |

## Not done (yet)

- **Stopping the plug-in sooner** (after about 10 s without requests instead of a minute): it would hold its 540 MB
  or more only while embedding; loading again takes 2–3 s.
- **A German and English vocabulary**: the tokenizer and the model's word embeddings hold 250,000 word pieces for
  50+ languages. Trimmed to those of German and English (an estimated 30,000–50,000) when building the plug-in, it
  would take an estimated 250–300 MB at rest and download 35 MB instead of 118, with the same results for those
  languages and worse ones for others. It needs a word list of both languages and rewriting the ONNX model's
  embedding matrix.

## Measuring again

Build the plug-in and let the app download its model (see `plugins/embeddings/README.md`), then

```sh
node plugins/embeddings/profile.mjs <built plug-in folder> <texts.json> --runtime <the app's bun>
```

`texts.json` is a JSON array of card texts, as `embeddingText` (`src/main/embeddings.ts`) makes them. The script talks
to the plug-in as the app does (batches of 64) and prints the time and memory for loading and embedding, and whether
a text gets the same vector in another batch. On the 600-text sample above:

```
600 texts, 189 characters on average, longest 2000
started (no model):          65 MB
model loaded:                0.4 s, peak 712 MB, at rest 712 MB
embedding in batches of 64:  3.4 s (5.7 ms a text), peak 726 MB, at rest 598 MB
same vector in another batch: yes
```
