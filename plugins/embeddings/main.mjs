// The "Meaning" plug-in: embeds card texts with a multilingual Sentence-BERT model, so the card graph can group
// cards by what they mean rather than by the words they share. The app runs this script with its own Bun and talks
// to it in JSON lines over stdin and stdout (src/main/plugins.ts, specs/embedding-plugin.md). The model is
// downloaded into ./models only when the app asks to prepare it, after the user agreed; embedding never uses the
// network. Card text stays on this computer.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { env, pipeline } from '@huggingface/transformers'

const MODELS_DIR = fileURLToPath(new URL('./models/', import.meta.url))

/**
 * The methods: Sentence-BERT trained on paraphrases in 50+ languages (German and English among them), 384 numbers per
 * text, Apache-2.0. int8 ("quantized", ~118 MB) is close to the full model for similarity and a quarter of its size.
 */
const METHODS = {
  // 128 tokens, as the model was trained (its max_seq_length): more only costs memory and time (attention grows with
  // the square of the length: with 512, the process grew to about 3 GB embedding 64 texts at once)
  sbert: { model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', dtype: 'q8', file: 'onnx/model_quantized.onnx', maxTokens: 128 }
}

// a download goes into ./models as <model>/<file>, the layout of local models: afterwards the model is loaded from
// there as a local one, with the network off
env.cacheDir = MODELS_DIR
env.localModelPath = MODELS_DIR

const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')

/** Whether the method's model is in ./models: then nothing is downloaded. */
const ready = (m) =>
  [m.file, 'tokenizer.json', 'tokenizer_config.json', 'config.json'].every((file) => existsSync(`${MODELS_DIR}${m.model}/${file}`))

/** The loaded models, by method. */
const loaded = new Map()

/** The method's model, loaded once; downloading it only when `download` is set. */
async function extractor(id, m, download, onProgress) {
  if (loaded.has(id)) return loaded.get(id)
  if (!download && !ready(m)) throw new Error('The model is not downloaded yet')
  env.allowRemoteModels = download
  env.allowLocalModels = !download
  // progress over all of the model's files, by bytes
  const files = new Map()
  const progress_callback = (event) => {
    if (event.status !== 'progress' || !event.total) return
    files.set(event.file, { loaded: event.loaded, total: event.total })
    let done = 0
    let total = 0
    for (const f of files.values()) {
      done += f.loaded
      total += f.total
    }
    onProgress?.({ done, total })
  }
  const pipe = await pipeline('feature-extraction', m.model, { dtype: m.dtype, progress_callback })
  pipe.tokenizer.model_max_length = m.maxTokens
  env.allowRemoteModels = false
  loaded.set(id, pipe)
  return pipe
}

const toBase64 = (vector) => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength).toString('base64')

async function handle({ id, op, method, texts }) {
  const m = METHODS[method]
  if (!m) return send({ id, error: `Unknown method ${method}` })
  if (op === 'status') return send({ id, result: { ready: ready(m) } })
  if (op === 'prepare') {
    await extractor(method, m, true, (progress) => send({ id, progress }))
    return send({ id, result: {} })
  }
  if (op === 'embed') {
    if (!Array.isArray(texts)) return send({ id, error: 'embed needs texts' })
    const pipe = await extractor(method, m, false)
    // one text at a time: the int8 model scales its numbers by what is in a batch, so in a batch a card's vector
    // would depend on the other cards in it; alone, a card always gets the same vector (and it is as fast).
    // Mean of the token vectors, length 1, as Sentence-BERT does; long texts are cut to what the model reads.
    const vectors = []
    for (const text of texts) {
      const output = await pipe(text, { pooling: 'mean', normalize: true })
      vectors.push(toBase64(Float32Array.from(output.data)))
    }
    return send({ id, result: { vectors } })
  }
  send({ id, error: `Unknown op ${op}` })
}

// one request at a time: the model computes on all cores already
let queue = Promise.resolve()
const input = createInterface({ input: process.stdin })
input.on('line', (line) => {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    return
  }
  queue = queue.then(() => handle(request).catch((e) => send({ id: request.id, error: e instanceof Error ? e.message : String(e) })))
})
// the app closed our input: it quit or stopped us. Ended by a signal, not process.exit: exiting runs ONNX Runtime's C++
// teardown, which aborts in Bun (a crash, and a crash report from macOS, each time the app quits)
input.on('close', () => queue.then(() => process.kill(process.pid, 'SIGTERM')))
