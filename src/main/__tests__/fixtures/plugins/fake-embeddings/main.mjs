// A fake embedding plug-in for the tests of src/main/plugins.ts, speaking the same protocol as a real one. Its
// "model" is a file it writes when prepared; its vectors are words hashed into 32 numbers, so texts that share
// words get similar vectors. Texts starting with these words make it misbehave on purpose: CRASH ends it, SLOW never
// answers, NOISE writes a line that is not protocol first. Runs in Node and in Bun.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const MODEL = new URL('./models/ready', import.meta.url)
const DIMS = 32

const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')

function vector(text) {
  const v = new Float32Array(DIMS)
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    let h = 0
    for (const ch of word) h = (h * 31 + ch.codePointAt(0)) >>> 0
    v[h % DIMS] += 1
  }
  const norm = Math.hypot(...v) || 1
  return Buffer.from(v.map((x) => x / norm).buffer).toString('base64')
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, op, method, texts } = JSON.parse(line)
  if (method !== 'fake') return send({ id, error: `Unknown method ${method}` })
  if (op === 'status') return send({ id, result: { ready: existsSync(MODEL) } })
  if (op === 'prepare') {
    for (let done = 0; done <= 3; done++) {
      send({ id, progress: { done, total: 3 } })
      await new Promise((r) => setTimeout(r, 5))
    }
    mkdirSync(new URL('./models/', import.meta.url), { recursive: true })
    writeFileSync(MODEL, 'ok')
    return send({ id, result: {} })
  }
  if (op === 'embed') {
    if (!existsSync(MODEL)) return send({ id, error: 'The model is not downloaded yet' })
    if (texts.some((t) => t.startsWith('CRASH'))) {
      process.stderr.write('fake plug-in: crashing on purpose\n')
      process.exit(3)
    }
    if (texts.some((t) => t.startsWith('SLOW'))) return
    if (texts.some((t) => t.startsWith('NOISE'))) process.stdout.write('loading weights...\n')
    return send({ id, result: { vectors: texts.map(vector) } })
  }
  send({ id, error: `Unknown op ${op}` })
})
