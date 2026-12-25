// A fake embedding plug-in for the tests of src/main/plugins.ts, speaking the same protocol as a real one. Its
// "model" is a file it writes when prepared; its vectors are words hashed into 32 numbers, so texts that share
// words get similar vectors. Texts starting with these words make it misbehave on purpose: CRASH ends it, SLOW never
// answers, NOISE writes a line that is not protocol first, NULL writes the line "null" first. With a file
// slow-prepare in its folder, preparing takes 2.75 s with progress, and other requests wait for it, as a real plug-in
// that answers one request at a time. Runs in Node and in Bun.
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

let preparing = Promise.resolve()

function call(id, name, args) {
  if (name === 'nap') return setTimeout(() => send({ id, result: 'napped' }), args[0])
  if (name === 'busy') {
    const end = Date.now() + args[0]
    while (Date.now() < end);
    return send({ id, result: 'busy' })
  }
  send({ id, error: `Unknown call ${name}` })
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, op, method, texts, name, args } = JSON.parse(line)
  if (op === 'call') return call(id, name, args)
  if (method !== 'fake') return send({ id, error: `Unknown method ${method}` })
  if (op !== 'prepare') await preparing
  if (op === 'status') return send({ id, result: { ready: existsSync(MODEL) } })
  if (op === 'prepare') {
    const slow = existsSync(new URL('./slow-prepare', import.meta.url))
    const steps = slow ? 10 : 3
    let done
    preparing = new Promise((r) => (done = r))
    for (let step = 0; step <= steps; step++) {
      send({ id, progress: { done: step, total: steps } })
      await new Promise((r) => setTimeout(r, slow ? 250 : 5))
    }
    mkdirSync(new URL('./models/', import.meta.url), { recursive: true })
    writeFileSync(MODEL, 'ok')
    done()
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
    if (texts.some((t) => t.startsWith('NULL'))) process.stdout.write('null\n')
    return send({ id, result: { vectors: texts.map(vector) } })
  }
  send({ id, error: `Unknown op ${op}` })
})
