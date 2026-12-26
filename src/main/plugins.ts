import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { parseManifest, runsInSandbox, type PluginManifest } from '../shared/plugins'
import { HELLO } from '../shared/pluginBackend'

export type { EmbeddingMethod, PluginManifest } from '../shared/plugins'
export { parseManifest }

// Plug-ins: optional parts installed into <data dir>/plugins/<id>/, so that the app itself stays small (see
// specs/plugins.md and specs/embedding-plugin.md). A plug-in's script is a process, not code loaded into the app: the
// app's own runtime (Bun, process.execPath) runs it, inside pluginSandbox.ts when `runsInSandbox` says so, and they
// talk in JSON lines over stdin and stdout. Native modules and models stay out of the main process, the window stays
// responsive while a plug-in computes, and a crash only ends the plug-in. No Electrobun import: the tests run a fake
// plug-in in Node.
//
// Protocol, one JSON object per line:
//   app → plug-in   { id, op: "call", name, args }          any hook or request of the plug-in (src/shared/pluginBackend.ts)
//                   { id, op: "status" | "prepare" | "embed", method, texts? }   the embedding methods' requests
//                   { reply, result } | { reply, error }    the answer to a request of the plug-in
//   plug-in → app   { id, progress: { done, total } }       while working, any number of times
//                   { id, result }                           the answer; `{ id, error }` when the request failed
//                   { id, host, args }                       the plug-in asks the app for something (answered with `reply`)
//                   { event, payload }                       the plug-in tells the app, and its window module, something
// `vectors` are base64 strings of little-endian Float32 values, one per text, normalized to length 1.

export interface InstalledPlugin {
  manifest: PluginManifest
  dir: string
}

export interface Progress {
  done: number
  total: number
}

const KEPT_VARIABLES =
  /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_.*|TZ|TMPDIR|TMP|TEMP|USERPROFILE|APPDATA|LOCALAPPDATA|SystemRoot|SystemDrive|windir|ComSpec|PATHEXT|USERNAME|COMPUTERNAME|HOMEDRIVE|HOMEPATH|ProgramData|ProgramFiles|OS|XDG_.*|(HTTP|HTTPS|NO)_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|DISPLAY|WAYLAND_DISPLAY|BRAINSPACE_.*)$/i

/** What a plug-in's script outside the sandbox gets of the environment: no tokens or keys. Hygiene, not a sandbox: such a script is an ordinary program with the user's rights. */
export function pluginEnvironment(env: Record<string, string | undefined>, extra: Record<string, string> = {}): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (value !== undefined && KEPT_VARIABLES.test(name)) kept[name] = value
  return { ...kept, ...extra }
}

const SANDBOX_VARIABLES = /^(SystemRoot|windir|TZ)$/i

const sandboxEnvironment = (env: Record<string, string | undefined>): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(env).filter(([name]) => SANDBOX_VARIABLES.test(name)))

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0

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
      for (const [what, file] of [['main script', manifest.main], ['ui module', manifest.ui]] as const) {
        if (!file) continue
        const path = resolve(folder, file)
        if (!path.startsWith(resolve(folder) + sep) || !existsSync(path)) throw new Error(`${what} ${file} is missing`)
      }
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
  timeoutMs: number
  probe?: boolean
}

export interface PluginProcessOptions {
  /** The program that runs the plug-in's script: the app's own Bun (the tests use Node). */
  runtime?: string
  sandbox?: string
  /** How long a request may go without an answer or progress. */
  timeoutMs?: number
  /** A plug-in without requests for this long is stopped; the next request starts it again. 0: never. */
  idleMs?: number
  /** Added to the environment the plug-in's script runs in. */
  env?: Record<string, string>
  /** Answers what the plug-in asks of the app (`host` messages). */
  onHost?: (name: string, args: unknown[]) => unknown
  /** What the plug-in tells the app. */
  onEvent?: (name: string, payload: unknown) => void
  /** The process ended without being stopped, e.g. crashed; with why. */
  onEnded?: (reason: string) => void
  onGone?: () => void
}

export interface CallOptions {
  onProgress?: (progress: Progress) => void
  timeoutMs?: number
}

// a plug-in that holds a model takes much memory (the Sentence-BERT one about 800 MB): it stops after a minute
// without requests, and starts again in a few seconds when needed
const DEFAULTS = { timeoutMs: 120_000, idleMs: 60_000, sandbox: join(import.meta.dirname, 'pluginSandbox.ts') }
const PING_MS = 1000
/** The last lines a plug-in wrote to stderr, for the error when it ends unexpectedly. */
const STDERR_LINES = 5

/** A running plug-in: started on the first request, stopped when idle, started again when it ended. */
export class PluginProcess {
  private child: ChildProcess | null = null
  private pending = new Map<number, Pending>()
  private lastId = 0
  private probing: Promise<void> | null = null
  private stops = 0
  private stderr: string[] = []
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private readonly o: Required<Pick<PluginProcessOptions, 'runtime' | 'sandbox' | 'timeoutMs' | 'idleMs'>> & PluginProcessOptions

  constructor(
    readonly plugin: InstalledPlugin,
    options: PluginProcessOptions = {}
  ) {
    // an option given as undefined (e.g. no runtime chosen) leaves the default
    const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined))
    this.o = { runtime: process.execPath, ...DEFAULTS, ...given }
  }

  get running(): boolean {
    return this.child !== null
  }

  /** Runs one of the plug-in's own functions (a hook, or a request of its window module) and gives its result. */
  call(name: string, args: unknown[] = [], options: CallOptions = {}): Promise<unknown> {
    return this.request({ op: 'call', name, args }, options.onProgress, options.timeoutMs)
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

  /** Starts the process if it is not running, e.g. to check that it starts. */
  ensureStarted(): void {
    this.start()
  }

  stop(): void {
    this.stops++
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.release()?.kill()
    this.failAll(new Error(`${this.plugin.manifest.name} was stopped`))
  }

  private release(): ChildProcess | null {
    const child = this.child
    this.child = null
    if (child) this.o.onGone?.()
    return child
  }

  private request(message: Record<string, unknown>, onProgress?: (progress: Progress) => void, timeoutMs?: number): Promise<unknown> {
    if (this.probing) {
      const stops = this.stops
      return this.probing.then(() => {
        if (stops !== this.stops) throw new Error(`${this.plugin.manifest.name} was stopped`)
        return this.request(message, onProgress, timeoutMs)
      })
    }
    const child = this.start()
    const id = ++this.lastId
    if (this.idleTimer) clearTimeout(this.idleTimer)
    return new Promise((resolve, reject) => {
      const ms = timeoutMs ?? this.o.timeoutMs
      const timer = this.timeout(id, ms)
      this.pending.set(id, { resolve, reject, onProgress, timer, timeoutMs: ms })
      child.stdin!.write(JSON.stringify({ id, ...message }) + '\n')
    })
  }

  private restartTimers(): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.timer = this.timeout(id, pending.timeoutMs)
    }
  }

  private timeout(id: number, ms: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const p = this.pending.get(id)
      if (!p) return
      if (p.probe) return this.restartLater()
      this.pending.delete(id)
      p.reject(new Error(`${this.plugin.manifest.name} did not answer in time`))
      this.probe()
    }, ms)
  }

  private probe(): void {
    const child = this.child
    if (!child) return
    const id = ++this.lastId
    const timer = this.timeout(id, PING_MS)
    this.probing = new Promise((done) => {
      const settle = (): void => {
        this.probing = null
        done()
      }
      this.pending.set(id, { resolve: settle, reject: settle, timer, timeoutMs: PING_MS, probe: true })
    })
    child.stdin!.write(JSON.stringify({ id, op: 'call', name: HELLO, args: [] }) + '\n')
  }

  private start(): ChildProcess {
    if (this.child) return this.child
    const { api, main, permissions } = this.plugin.manifest
    const script = join(this.plugin.dir, main ?? '')
    const sandboxed = runsInSandbox(api, main !== undefined, permissions)
    const child = spawn(this.o.runtime, sandboxed ? [this.o.sandbox, script] : [script], {
      cwd: sandboxed ? dirname(this.o.sandbox) : this.plugin.dir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: sandboxed ? sandboxEnvironment(process.env) : pluginEnvironment(process.env, this.o.env)
    })
    this.child = child
    this.stderr = []
    createInterface({ input: child.stdout }).on('line', (line) => this.receive(child, line))
    createInterface({ input: child.stderr }).on('line', (line) => {
      this.stderr = [...this.stderr, line].slice(-STDERR_LINES)
    })
    const ended = (reason: string): void => {
      if (this.child !== child) return
      this.release()
      const detail = this.stderr.length ? `: ${this.stderr.join(' / ')}` : ''
      const message = `${this.plugin.manifest.name} ${reason}${detail}`
      this.failAll(new Error(message))
      this.o.onEnded?.(message)
    }
    child.on('error', (e) => ended(`could not start (${e.message})`))
    child.on('exit', (code, signal) => ended(`ended (${signal ?? `code ${code}`})`))
    // a plug-in whose input is closed early must not crash the app with EPIPE
    child.stdin.on('error', () => {})
    return child
  }

  private receive(child: ChildProcess, line: string): void {
    let message: { id?: unknown; progress?: Progress; result?: unknown; error?: unknown; host?: unknown; args?: unknown; event?: unknown; payload?: unknown }
    try {
      message = JSON.parse(line) as typeof message
    } catch {
      return // not protocol: e.g. a library's log line
    }
    if (!message || typeof message !== 'object') return
    if (isText(message.event)) return this.tell(message.event, message.payload)
    if (isText(message.host) && typeof message.id === 'number') return void this.answerHost(child, message.id, message.host, Array.isArray(message.args) ? message.args : [])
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

  /** What the plug-in tells the app must never throw into the process's output stream. */
  private tell(name: string, payload: unknown): void {
    try {
      this.o.onEvent?.(name, payload)
    } catch (e) {
      console.error(`${this.plugin.manifest.id}: handling ${name} failed`, e)
    }
  }

  private async answerHost(child: ChildProcess, id: number, name: string, args: unknown[]): Promise<void> {
    if (this.child !== child && name.startsWith('fetch.')) return
    let reply: Record<string, unknown>
    try {
      if (!this.o.onHost) throw new Error('The app does not answer plug-ins here')
      reply = { reply: id, result: (await this.o.onHost(name, args)) ?? null }
    } catch (e) {
      reply = { reply: id, error: e instanceof Error ? e.message : String(e) }
    }
    // the plug-in may have ended while the app was working on its question
    if (this.child === child) child.stdin!.write(JSON.stringify(reply) + '\n')
  }

  private idleLater(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    if (!this.o.idleMs) return
    this.idleTimer = setTimeout(() => this.stop(), this.o.idleMs)
    this.idleTimer.unref?.()
  }

  private restartLater(): void {
    this.release()?.kill()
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
