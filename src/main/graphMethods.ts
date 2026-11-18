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
  graphCards(deckId: number | null): GraphCard[]
  buildGraph(cards: readonly GraphCard[], options?: Partial<GraphOptions>, embeddings?: Embeddings, signal?: AbortSignal): Promise<CardGraph>
  /** All cards' ids, to forget the embeddings of cards that are gone. */
  allCardIds(): number[]
}

/**
 * How the cache knows a method's embeddings: by plug-in, method and the plug-in's version, since a new version may
 * embed otherwise (those of an older version are then forgotten, see `prune`).
 */
const cacheKey = (plugin: InstalledPlugin, method: string): string => `${plugin.manifest.id}/${method}@${plugin.manifest.version}`

/** A graph request stopped because a newer one came: the window no longer waits for it. */
export class GraphReplaced extends Error {
  constructor() {
    super('a newer card graph was asked for')
  }
}

export class GraphMethods {
  private processes = new Map<string, PluginProcess>()
  /** The request being worked on: a newer one stops it (the window shows one graph at a time). */
  private running: AbortController | null = null

  constructor(
    private readonly pluginsDir: string,
    private readonly cache: EmbeddingCache,
    private readonly options: PluginProcessOptions = {}
  ) {}

  /** Words, and the methods of the plug-ins installed now (looked up each time, so a new plug-in shows at once). */
  async list(): Promise<GraphMethod[]> {
    const methods = [WORDS_METHOD]
    for (const plugin of findPlugins(this.pluginsDir).plugins) {
      for (const m of plugin.manifest.methods) {
        // a plug-in that cannot say whether it is ready is offered anyway: using it shows what is wrong
        const ready = await this.process(plugin).ready(m.id).catch(() => false)
        methods.push({ id: `${plugin.manifest.id}/${m.id}`, label: m.label, ready, download: m.download })
      }
    }
    return methods
  }

  /**
   * The graph with this method; with words when it is words, or when the plug-in method fails. A newer request stops
   * this one (between batches of cards, or its comparing threads), which then rejects with `GraphReplaced`. Afterwards,
   * the embeddings of cards that are gone and of plug-ins no longer installed are forgotten.
   */
  async graph(
    source: GraphSource,
    deckId: number | null,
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
      this.prune(source)
    }
  }

  /** Forgets embeddings no graph can use any more: of cards that are gone, of methods no installed plug-in has. */
  private prune(source: GraphSource): void {
    try {
      const { plugins, problems } = findPlugins(this.pluginsDir)
      // while a plug-in's folder has a problem, its embeddings may still be wanted once it is fixed: keep them all
      const methods = problems.length ? null : plugins.flatMap((p) => p.manifest.methods.map((m) => cacheKey(p, m.id)))
      const cards = source.allCardIds()
      if (methods) this.cache.prune(cards, methods)
      else this.cache.prune(cards, this.cache.methods())
    } catch (e) {
      console.error('Card graph: forgetting old embeddings failed:', e)
    }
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
    const plugin = findPlugins(this.pluginsDir).plugins.find((p) => p.manifest.id === pluginId)
    if (!plugin || !methodId || !plugin.manifest.methods.some((m) => m.id === methodId)) {
      throw new Error(`the plug-in for ${method} is not installed`)
    }
    const process = this.process(plugin)
    if (!(await process.ready(methodId))) {
      await process.prepare(methodId, ({ done, total }) => onProgress?.({ phase: 'model', done, total }))
    }
    // the cache keeps the full name with the plug-in's version, the plug-in knows only its own method's
    const embedder = { embed: (_method: string, texts: readonly string[]) => process.embed(methodId, texts) }
    return embedCards(cards, cacheKey(plugin, methodId), embedder, this.cache, ({ done, total }) => onProgress?.({ phase: 'cards', done, total }), signal)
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
