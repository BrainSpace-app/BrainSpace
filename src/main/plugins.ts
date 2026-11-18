import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'

// Plug-ins: optional parts installed into <data dir>/plugins/<id>/, so that the app itself stays small (see
// specs/embedding-plugin.md). A plug-in is a process, not code loaded into the app: the app's own runtime (Bun,
// process.execPath) runs the plug-in's main script, and they talk in JSON lines over stdin and stdout. Native
// modules and models stay out of the main process, the window stays responsive while a plug-in computes, and a
// crash only ends the plug-in. No Electrobun import: the tests run a fake plug-in in Node.
//
// Protocol, one JSON object per line:
//   app → plug-in   { id, op: "status" | "prepare" | "embed", method, texts? }
//   plug-in → app   { id, progress: { done, total } }   while preparing (downloading a model), any number of times
//                   { id, result }                        status: { ready }, prepare: {}, embed: { vectors }
//                   { id, error }                         the request failed; the plug-in keeps running
// `vectors` are base64 strings of little-endian Float32 values, one per text, normalized to length 1.

/** A way to turn cards into vectors that a plug-in offers. */
export interface EmbeddingMethod {
  id: string
  /** For the method picker, e.g. "Meaning (Sentence-BERT)". */
  label: string
  /** What it embeds; only text for now. */
  input: 'text'
  /** What preparing it downloads, in bytes (0 for nothing), to ask before. */
  download: number
}

/** plugin.json */
export interface PluginManifest {
  id: string
  name: string
  version: string
  /** The script the runtime runs, relative to the plug-in's folder. */
  main: string
  methods: EmbeddingMethod[]
}

export interface InstalledPlugin {
  manifest: PluginManifest
  dir: string
}

export interface Progress {
  done: number
  total: number
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** The manifest, or an error saying what is wrong with it. */
export function parseManifest(json: unknown): PluginManifest {
  const m = json as Partial<PluginManifest> | null
  if (!m || typeof m !== 'object') throw new Error('plugin.json is not an object')
  if (!isText(m.id) || !/^[a-z0-9][a-z0-9-]*$/.test(m.id)) throw new Error('plugin.json needs an id of a-z, 0-9 and -')
  if (!isText(m.name) || !isText(m.version) || !isText(m.main)) throw new Error('plugin.json needs a name, version and main')
  if (!Array.isArray(m.methods)) throw new Error('plugin.json needs methods')
  for (const method of m.methods) {
    if (!isText(method?.id) || !isText(method.label) || method.input !== 'text' || !(method.download >= 0)) {
      throw new Error('Each method in plugin.json needs an id, a label, input "text" and a download size')
    }
  }
  return { id: m.id, name: m.name, version: m.version, main: m.main, methods: m.methods }
}

/**
 * The plug-ins installed in `dir`: each folder with a valid plugin.json whose main script is inside it. Broken
 * ones are left out and reported, so that one bad plug-in does not hide the others.
 */
export function findPlugins(dir: string): { plugins: InstalledPlugin[]; problems: string[] } {
  const plugins: InstalledPlugin[] = []
  const problems: string[] = []
  if (!existsSync(dir)) return { plugins, problems }
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory()) continue
    const folder = join(dir, entry.name)
    try {
      const manifest = parseManifest(JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8')))
      const main = resolve(folder, manifest.main)
      if (!main.startsWith(resolve(folder) + sep) || !existsSync(main)) throw new Error(`main script ${manifest.main} is missing`)
      plugins.push({ manifest, dir: folder })
    } catch (e) {
      problems.push(`${entry.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { plugins, problems }
}

interface Pending {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  onProgress?: (progress: Progress) => void
  timer: ReturnType<typeof setTimeout>
}

export interface PluginProcessOptions {
  /** The program that runs the plug-in's script: the app's own Bun (the tests use Node). */
  runtime?: string
  /** How long a request may go without an answer or progress. */
  timeoutMs?: number
  /** A plug-in without requests for this long is stopped; the next request starts it again. */
  idleMs?: number
}

// a plug-in that holds a model takes much memory (the Sentence-BERT one about 800 MB): it stops after a minute
// without requests, and starts again in a few seconds when needed
const DEFAULTS = { timeoutMs: 120_000, idleMs: 60_000 }
/** The last lines a plug-in wrote to stderr, for the error when it ends unexpectedly. */
const STDERR_LINES = 5

/** A running plug-in: started on the first request, stopped when idle, started again when it ended. */
export class PluginProcess {
  private child: ChildProcess | null = null
  private pending = new Map<number, Pending>()
  private lastId = 0
  private stderr: string[] = []
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private readonly o: Required<PluginProcessOptions>

  constructor(
    readonly plugin: InstalledPlugin,
    options: PluginProcessOptions = {}
  ) {
    this.o = { runtime: process.execPath, ...DEFAULTS, ...options }
  }

  /** Whether the method's model is there, so that using it downloads nothing. */
  async ready(method: string): Promise<boolean> {
    const result = (await this.request({ op: 'status', method })) as { ready?: unknown }
    return result?.ready === true
  }

  /** Gets the method ready, e.g. downloads its model, reporting progress. */
  async prepare(method: string, onProgress?: (progress: Progress) => void): Promise<void> {
    await this.request({ op: 'prepare', method }, onProgress)
  }

  /** One vector per text. */
  async embed(method: string, texts: readonly string[]): Promise<Float32Array[]> {
    if (!texts.length) return []
    const result = (await this.request({ op: 'embed', method, texts })) as { vectors?: unknown }
    const vectors = result?.vectors
    if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every(isText)) {
      throw new Error(`${this.plugin.manifest.name} answered with ${Array.isArray(vectors) ? vectors.length : 'no'} vectors for ${texts.length} texts`)
    }
    return vectors.map(decodeVector)
  }

  stop(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.child?.kill()
    this.child = null
    this.failAll(new Error(`${this.plugin.manifest.name} was stopped`))
  }

  private request(message: Record<string, unknown>, onProgress?: (progress: Progress) => void): Promise<unknown> {
    const child = this.start()
    const id = ++this.lastId
    if (this.idleTimer) clearTimeout(this.idleTimer)
    return new Promise((resolve, reject) => {
      const timer = this.timeout(id)
      this.pending.set(id, { resolve, reject, onProgress, timer })
      child.stdin!.write(JSON.stringify({ id, ...message }) + '\n')
    })
  }

  private restartTimers(): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.timer = this.timeout(id)
    }
  }

  private timeout(id: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      p.reject(new Error(`${this.plugin.manifest.name} did not answer in time`))
      // it may be stuck: the next request starts it afresh
      this.restartLater()
    }, this.o.timeoutMs)
  }

  private start(): ChildProcess {
    if (this.child) return this.child
    const main = join(this.plugin.dir, this.plugin.manifest.main)
    const child = spawn(this.o.runtime, [main], { cwd: this.plugin.dir, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    this.stderr = []
    createInterface({ input: child.stdout }).on('line', (line) => this.receive(line))
    createInterface({ input: child.stderr }).on('line', (line) => {
      this.stderr = [...this.stderr, line].slice(-STDERR_LINES)
    })
    const ended = (reason: string): void => {
      if (this.child !== child) return
      this.child = null
      const detail = this.stderr.length ? `: ${this.stderr.join(' / ')}` : ''
      this.failAll(new Error(`${this.plugin.manifest.name} ${reason}${detail}`))
    }
    child.on('error', (e) => ended(`could not start (${e.message})`))
    child.on('exit', (code, signal) => ended(`ended (${signal ?? `code ${code}`})`))
    // a plug-in whose input is closed early must not crash the app with EPIPE
    child.stdin.on('error', () => {})
    return child
  }

  private receive(line: string): void {
    let message: { id?: unknown; progress?: Progress; result?: unknown; error?: unknown }
    try {
      message = JSON.parse(line) as typeof message
    } catch {
      return // not protocol: e.g. a library's log line
    }
    if (!message || typeof message !== 'object') return
    const p = typeof message.id === 'number' ? this.pending.get(message.id) : undefined
    if (!p) return
    if (message.progress) {
      // it answers one request at a time: while it works on one, the ones waiting behind it are not stuck either
      this.restartTimers()
      p.onProgress?.(message.progress)
      return
    }
    clearTimeout(p.timer)
    this.pending.delete(message.id as number)
    if (message.error !== undefined) p.reject(new Error(typeof message.error === 'string' ? message.error : JSON.stringify(message.error)))
    else p.resolve(message.result)
    if (!this.pending.size) this.idleLater()
  }

  private idleLater(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.stop(), this.o.idleMs)
    this.idleTimer.unref?.()
  }

  private restartLater(): void {
    const child = this.child
    this.child = null
    child?.kill()
    this.failAll(new Error(`${this.plugin.manifest.name} did not answer in time`))
  }

  private failAll(error: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(error)
    }
    this.pending.clear()
  }
}

/** A plug-in's vector: base64 of little-endian Float32 values. */
export function decodeVector(base64: string): Float32Array {
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length % 4 !== 0 || bytes.length === 0) throw new Error('A plug-in sent a broken vector')
  // a copy: the bytes of a Buffer may not start at a multiple of 4
  const copy = new Uint8Array(bytes)
  return new Float32Array(copy.buffer)
}

/** The reverse of `decodeVector`, for plug-ins and tests. */
export function encodeVector(vector: Float32Array): string {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength).toString('base64')
}
