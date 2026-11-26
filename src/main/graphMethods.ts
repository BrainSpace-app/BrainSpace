import type { GraphScope } from '../shared/api'
import { WORDS_METHOD as WORDS_ID, type CardGraph, type CardGraphResult, type GraphMethod, type GraphProgress } from '../shared/api'

/** A graph as made here: the service adds what it remembers of it (`Service.rememberGraph`). */
export type MadeGraph = Omit<CardGraphResult, 'positions'>
import type { Embeddings, GraphCard, GraphOptions } from './cardGraph'
import { embedCards, type EmbeddingCache } from './embeddings'
import { findPlugins, PluginProcess, type InstalledPlugin, type PluginProcessOptions } from './plugins'

// The ways to compare cards for the card graph: by their words (TF-IDF, built in), or by an embedding method of an
// installed plug-in (specs/embedding-plugin.md). A plug-in method that fails never breaks the graph: it falls back
// to words, with a notice. No Electrobun import: the tests use it with a fake plug-in.

export const WORDS = WORDS_ID
const WORDS_METHOD: GraphMethod = { id: WORDS, label: 'Words (TF-IDF)', ready: true, download: 0 }

/** Where the graph's cards come from and how it is built: the service. */
export interface GraphSource {
  graphCards(deckId: GraphScope): GraphCard[]
  buildGraph(cards: readonly GraphCard[], options?: Partial<GraphOptions>, embeddings?: Embeddings, signal?: AbortSignal): Promise<CardGraph>
  /** All cards' ids, to forget the embeddings of cards that are gone. */
  allCardIds(): number[]
}

/**
 * How the cache knows a method's embeddings: by plug-in, method and the plug-in's version, since a new version may
 * embed otherwise (those of an older version are then forgotten, see `prune`).
 */
const cacheKey = (plugin: InstalledPlugin, method: string): string => `${plugin.manifest.id}/${method}@${plugin.manifest.version}`

/** A plug-in method as search uses it: the cache's name for its embeddings, and a way to embed texts with it. */
export interface SearchEmbedder {
  method: string
  embed(texts: readonly string[]): Promise<Float32Array[]>
}

/** A graph request stopped because a newer one came: the window no longer waits for it. */
export class GraphReplaced extends Error {
  constructor() {
    super('a newer card graph was asked for')
  }
}

export class GraphMethods {
  private processes = new Map<string, PluginProcess>()
  /** Whether a plug-in method's model is there, by process and method: asking starts the plug-in, which is slow. */
  private readiness = new Map<string, boolean>()
  /** The request being worked on: a newer one stops it (the window shows one graph at a time). */
  private running: AbortController | null = null

  constructor(
    private readonly pluginsDir: string,
    private readonly cache: EmbeddingCache,
    private readonly options: PluginProcessOptions = {},
    /** Whether the plug-in manager has the plug-in on and checked; only those offer their methods. */
    private readonly isEnabled: (pluginId: string) => boolean = () => true
  ) {}

  /** Words, and the methods of the plug-ins installed now (looked up each time, so a new plug-in shows at once). */
  async list(): Promise<GraphMethod[]> {
    const offered = findPlugins(this.pluginsDir).plugins.filter((p) => this.isEnabled(p.manifest.id)).flatMap((plugin) => plugin.manifest.methods.map((m) => ({ plugin, m })))
    const methods = await Promise.all(
      offered.map(async ({ plugin, m }) => ({
        id: `${plugin.manifest.id}/${m.id}`,
        label: m.label,
        // a plug-in that cannot say whether it is ready is offered anyway: using it shows what is wrong
        ready: await this.isReady(plugin, m.id).catch(() => false),
        download: m.download
      }))
    )
    return [WORDS_METHOD, ...methods]
  }

  /**
   * The graph with this method; with words when it is words, or when the plug-in method fails. A newer request stops
   * this one (between batches of cards, or its comparing threads), which then rejects with `GraphReplaced`.
   */
  async graph(
    source: GraphSource,
    deckId: GraphScope,
    method: string,
    onProgress?: (progress: GraphProgress) => void,
    options: Partial<GraphOptions> = {}
  ): Promise<MadeGraph> {
    this.running?.abort()
    const run = new AbortController()
    this.running = run
    // loaded once: the cards embedded are the cards compared, also when they change meanwhile
    const cards = source.graphCards(deckId)
    const byWords = async (notice: string | null): Promise<MadeGraph> => {
      try {
        return { ...(await source.buildGraph(cards, options, undefined, run.signal)), method: WORDS, notice }
      } catch (e) {
        if (run.signal.aborted) throw new GraphReplaced()
        throw e
      }
    }
    try {
      if (method === WORDS) return await byWords(null)
      try {
        const embeddings = await this.embeddings(cards, method, onProgress, run.signal)
        return { ...(await source.buildGraph(cards, options, embeddings, run.signal)), method, notice: null }
      } catch (e) {
        if (run.signal.aborted) throw new GraphReplaced()
        const reason = e instanceof Error ? e.message : String(e)
        return await byWords(`Compared by words instead: ${reason}`)
      }
    } finally {
      if (this.running === run) this.running = null
      // a graph by words uses no embeddings: forgetting old ones (a scan of all cards) waits for one that does
      if (method !== WORDS) this.prune(source)
    }
  }

  /**
   * Forgets embeddings no graph can use any more: of cards that are gone, of methods no installed plug-in has. Runs
   * when the app starts and after each graph by a plug-in.
   */
  prune(source: GraphSource): void {
    try {
      const methods = this.installedMethods()
      const cards = source.allCardIds()
      if (methods) this.cache.prune(cards, methods)
      else this.cache.prune(cards, this.cache.methods())
    } catch (e) {
      console.error('Card graph: forgetting old embeddings failed:', e)
    }
  }

  /**
   * The cache's names of the methods the installed plug-ins have, on or off; null while a plug-in's folder has a
   * problem, as its embeddings may still be wanted once it is fixed.
   */
  installedMethods(): string[] | null {
    const { plugins, problems } = findPlugins(this.pluginsDir)
    return problems.length ? null : plugins.flatMap((p) => p.manifest.methods.map((m) => cacheKey(p, m.id)))
  }

  /**
   * The first method of a plug-in that is on and has its model, for search; else why there is none. Search never
   * downloads a model, and embedding for it leaves a running graph alone: both use the same plug-in process.
   */
  async searchEmbedder(): Promise<SearchEmbedder | { reason: string }> {
    const offering = findPlugins(this.pluginsDir).plugins.filter((p) => p.manifest.methods.length > 0)
    if (!offering.length) return { reason: 'no plug-in that compares by meaning is installed' }
    const enabled = offering.filter((p) => this.isEnabled(p.manifest.id))
    if (!enabled.length) return { reason: `the plug-in ${offering[0].manifest.name} is turned off` }
    let failure: string | null = null
    for (const plugin of enabled)
      for (const { id } of plugin.manifest.methods) {
        try {
          if (!(await this.isReady(plugin, id))) continue
        } catch (e) {
          failure ??= `the plug-in ${plugin.manifest.name} failed (${e instanceof Error ? e.message : String(e)})`
          continue
        }
        const process = this.process(plugin)
        return { method: cacheKey(plugin, id), embed: (texts) => process.embed(id, texts) }
      }
    return { reason: failure ?? `the model of ${enabled[0].manifest.name} is not downloaded yet: download it from the card graph's "Compare by" menu` }
  }

  /** Stops the running plug-ins, e.g. when the app quits. */
  stop(): void {
    for (const p of this.processes.values()) p.stop()
    this.processes.clear()
  }

  private async embeddings(
    cards: GraphCard[],
    method: string,
    onProgress: ((progress: GraphProgress) => void) | undefined,
    signal: AbortSignal
  ): Promise<Embeddings> {
    const [pluginId, methodId] = method.split('/')
    const plugin = findPlugins(this.pluginsDir).plugins.find((p) => p.manifest.id === pluginId && this.isEnabled(p.manifest.id))
    if (!plugin || !methodId || !plugin.manifest.methods.some((m) => m.id === methodId)) {
      throw new Error(`the plug-in for ${method} is not installed or is turned off`)
    }
    const process = this.process(plugin)
    if (!(await this.isReady(plugin, methodId))) {
      await process.prepare(methodId, ({ done, total }) => onProgress?.({ phase: 'model', done, total }))
      this.readiness.set(this.readyKey(plugin, methodId), true)
    }
    // the cache keeps the full name with the plug-in's version, the plug-in knows only its own method's
    const embedder = { embed: (_method: string, texts: readonly string[]) => process.embed(methodId, texts) }
    return embedCards(cards, cacheKey(plugin, methodId), embedder, this.cache, ({ done, total }) => onProgress?.({ phase: 'cards', done, total }), signal)
  }

  private readyKey = (plugin: InstalledPlugin, method: string): string => `${plugin.dir}@${plugin.manifest.version}/${method}`

  /** Whether the method's model is there; asked of the plug-in once, then known (it changes only by `prepare`). */
  private async isReady(plugin: InstalledPlugin, method: string): Promise<boolean> {
    const key = this.readyKey(plugin, method)
    const known = this.readiness.get(key)
    if (known !== undefined) return known
    const ready = await this.process(plugin).ready(method)
    this.readiness.set(key, ready)
    return ready
  }

  /** The plug-in's process, one per installed version. */
  private process(plugin: InstalledPlugin): PluginProcess {
    const key = `${plugin.dir}@${plugin.manifest.version}`
    let p = this.processes.get(key)
    if (!p) {
      p = new PluginProcess(plugin, this.options)
      this.processes.set(key, p)
    }
    return p
  }
}
