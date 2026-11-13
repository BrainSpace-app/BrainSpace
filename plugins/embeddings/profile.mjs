// Measures the built "Meaning" plug-in as the app uses it: started with Bun, spoken to in JSON lines, texts sent in
// batches of 64 (src/main/embeddings.ts). Prints how long loading the model and embedding take, and the process's
// memory (resident set, sampled every 100 ms): at its peak, and at rest after loading and after embedding. Also checks
// that a text gets the same vector in another batch. See docs/embedding-plugin-memory.md.
//
//   node plugins/embeddings/profile.mjs <built plug-in folder> <texts.json> [--runtime <bun>]
//
// texts.json: a JSON array of card texts (as embeddingText in src/main/embeddings.ts makes them). The plug-in's model
// must be downloaded already. macOS and Linux (uses ps).
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { runtime: { type: 'string', default: 'bun' } } })
if (positionals.length !== 2) {
  console.error('usage: profile.mjs <built plug-in folder> <texts.json> [--runtime <bun>]')
  process.exit(2)
}
const dir = resolve(positionals[0])
const texts = JSON.parse(readFileSync(positionals[1], 'utf8'))
const BATCH = 64

const child = spawn(values.runtime, [join(dir, 'main.mjs')], { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'] })
const pending = new Map()
let lastId = 0
createInterface({ input: child.stdout }).on('line', (line) => {
  const message = JSON.parse(line)
  const p = pending.get(message.id)
  if (!p || message.progress) return
  pending.delete(message.id)
  if (message.error) p.reject(new Error(message.error))
  else p.resolve(message.result)
})
const request = (message) =>
  new Promise((resolve, reject) => {
    const id = ++lastId
    pending.set(id, { resolve, reject })
    child.stdin.write(JSON.stringify({ id, ...message }) + '\n')
  })

const rss = () => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(child.pid)]).toString().trim()) * 1024
let peak = 0
const sampler = setInterval(() => (peak = Math.max(peak, rss())), 100)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const mb = (bytes) => `${Math.round(bytes / 1048576)} MB`

const { ready } = await request({ op: 'status', method: 'sbert' })
if (!ready) throw new Error('the model is not downloaded: let the app download it first')
const started = rss()

let t = performance.now()
await request({ op: 'embed', method: 'sbert', texts: ['load'] })
const loadSeconds = (performance.now() - t) / 1000
await pause(1000)
const loaded = rss()
const loadPeak = peak

t = performance.now()
const vectors = []
for (let i = 0; i < texts.length; i += BATCH) vectors.push(...(await request({ op: 'embed', method: 'sbert', texts: texts.slice(i, i + BATCH) })).vectors)
const embedSeconds = (performance.now() - t) / 1000
await pause(1000)
const atRest = rss()

// the first 20 texts again, in another batch (reversed, with others): the same vectors?
const again = (await request({ op: 'embed', method: 'sbert', texts: [...texts.slice(0, 40)].reverse() })).vectors.reverse()
const same = again.slice(0, 20).every((v, i) => v === vectors[i])

clearInterval(sampler)
child.stdin.end()
const chars = texts.map((s) => s.length)
console.log(`${texts.length} texts, ${Math.round(chars.reduce((a, b) => a + b, 0) / texts.length)} characters on average, longest ${Math.max(...chars)}`)
console.log(`started (no model):          ${mb(started)}`)
console.log(`model loaded:                ${loadSeconds.toFixed(1)} s, peak ${mb(loadPeak)}, at rest ${mb(loaded)}`)
console.log(`embedding in batches of ${BATCH}:  ${embedSeconds.toFixed(1)} s (${((1000 * embedSeconds) / texts.length).toFixed(1)} ms a text), peak ${mb(peak)}, at rest ${mb(atRest)}`)
console.log(`same vector in another batch: ${same ? 'yes' : 'no'}`)
