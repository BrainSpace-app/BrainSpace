import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { CardRecord } from '../shared/api'
import type { CheckStep, ExtensionPoint, PluginCheck } from '../shared/plugins'
import { answerCard, exportWithPlugin } from './coreOps'
import { Store } from './db'
import { readDeckFile, writeDeckFile, planImport } from './deckFile'
import { MediaStore } from './media'
import { ProcessHooks, type HookTarget } from './pluginHooks'
import { hostHandler } from './pluginHostApi'
import { readManifest } from './pluginInstall'
import { PluginSettings } from './pluginStore'
import { argumentShape } from './pluginTools'
import { PluginProcess, type InstalledPlugin } from './plugins'
import { Service } from './service'
import { serviceHandlers, type Handlers } from './serviceHandlers'

// What every plug-in goes through each time it loads (specs/plugins.md): its file, its script, and the core of the app
// running with its hooks on a scratch database, so that a plug-in cannot touch real data while it is being checked and
// the real app is never the one that finds out that a plug-in breaks it. The window's part of the checks is reported
// by the window (the manager adds it). No Electrobun import.

export interface CheckOptions {
  /** The program that runs the plug-in's script (the tests use Node). */
  runtime?: string
  sandbox?: string
  /** How long the script may take to start and answer, in ms. */
  processMs?: number
  /** How long the whole battery on the core may take. */
  coreMs?: number
  /** How long one hook call may take while checking. */
  hookMs?: number
  /** Where the scratch folders are made. */
  scratchRoot?: string
}

export const CHECK_TIMES = { processMs: 15_000, coreMs: 30_000, hookMs: 5_000 }

/** The points that tell a script what happens in the app; the checks tell it each with a sample. */
const EVENT_POINTS = ['cards.changed', 'decks.changed', 'app.ready', 'deck.opened', 'folder.opened', 'study.ended'] as const satisfies ExtensionPoint[]

/** The extension points a script answers; each needs a handler of that name. */
const BACKEND_POINTS: ExtensionPoint[] = [
  'study.rating',
  'study.beforeAnswer',
  'study.afterAnswer',
  'study.outcome',
  'study.judgeTypedAnswer',
  'cards.suggestVariants',
  'import.format',
  'export.format',
  'mcp.tool',
  'sync.target',
  ...EVENT_POINTS
]

const sampleEvent = (point: (typeof EVENT_POINTS)[number], deckId: number, cardIds: number[]): Record<string, unknown> => {
  switch (point) {
    case 'cards.changed':
      return { kind: 'updated', cardIds, deckId }
    case 'decks.changed':
      return { kind: 'renamed', deckId }
    case 'app.ready':
      return { reason: 'start' }
    case 'deck.opened':
      return { deckId }
    case 'folder.opened':
      return { path: 'Spaces/Check', space: true }
    case 'study.ended':
      return { deckId, deckIds: [deckId], answered: cardIds.length }
  }
}

const refuseCalls = (): Promise<never> => Promise.reject(new Error('Calls to other plug-ins are not available while the plug-in is being checked'))

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function withDeadline<T>(work: Promise<T>, ms: number, message: () => string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message())), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

interface Scratch {
  dir: string
  store: Store
  media: MediaStore
  service: Service
  settings: PluginSettings
  close(): void
}

function makeScratch(root: string): Scratch {
  const dir = mkdtempSync(join(root, 'brainspace-check-'))
  const store = new Store(join(dir, 'check.db'))
  return {
    dir,
    store,
    media: new MediaStore(join(dir, 'media')),
    service: new Service(store),
    settings: new PluginSettings(join(dir, 'plugin-data')),
    close() {
      try {
        store.close()
      } catch {
        // already closed
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

/** What the scratch app answers a plug-in: the app's own handlers on the scratch database, and empty notes. */
function scratchHandlers(service: Service, hooks: ProcessHooks): Handlers {
  return {
    ...serviceHandlers(service, hooks),
    'notes:tree': () => [],
    'notes:search': () => [],
    'notes:backlinks': () => [],
    'notes:read': () => {
      throw new Error('There is no such note')
    }
  }
}

type Part = [problem: string, run: () => void | Promise<void>]

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function batteryParts(plugin: InstalledPlugin, scratch: Scratch, hooks: ProcessHooks): Part[] {
  const { service, store, media } = scratch
  const { manifest } = plugin
  let deckId = 0
  let cards: number[] = []
  const parts: Part[] = [
    ['The database is not healthy', () => assert(store.integrity() === 'ok', store.integrity())],
    [
      'The deck list broke',
      () => {
        const deck = service.createDeck('Check deck')
        deckId = deck.id
        assert(service.decks().some((d) => d.id === deck.id), 'a new deck is not in the list')
      }
    ],
    [
      'Adding or editing cards broke',
      () => {
        const add = (front: string, back: string, variants?: CardRecord['variants']): number => service.addCard({ deckId, front, back, tags: 'check', variants }).id
        cards = [
          add('What is the capital of France?', 'Paris'),
          add('What is 2 + 2?', '4', [{ type: 'typed', question: '', answer: '4' }]),
          add('Which planet is closest to the sun?', 'Mercury')
        ]
        service.updateCard(cards[0], { deckId, front: 'What is the capital of France? (edited)', back: 'Paris', tags: 'check' })
        assert(service.searchCards('edited', deckId).some((c) => c.id === cards[0]), 'an edited card is not found')
        service.setCardVariants(cards[2], [{ type: 'trueFalse', statement: 'Mercury is the closest planet to the sun', correct: true }])
        assert(service.getCard(cards[2]).variants.length === 1, 'the card types of a card were not kept')
        assert(service.searchCards('', deckId).length === cards.length, 'cards are missing from their deck')
      }
    ],
    [
      'Studying broke',
      async () => {
        const answered: number[] = []
        for (const rating of [3, 1, 4] as const) {
          const { item } = service.study(deckId)
          if (!item) break
          await answerCard(service, hooks, item.card.id, rating, 1500)
          answered.push(item.card.id)
        }
        assert(answered.length > 0, 'no card was offered to study')
        service.stats(deckId)
        service.heatmap(deckId)
      }
    ],
    ['Undoing an answer broke', () => assert(service.undo(), 'the answer could not be undone')],
    ...EVENT_POINTS.filter((point) => manifest.extends.includes(point)).map((point): Part => [
      `Telling it about ${point} broke`,
      () => hooks.notify(point, sampleEvent(point, deckId, cards))
    ]),
    [
      'CSV export and import broke',
      () => {
        const { text, count } = service.exportText(deckId)
        assert(count === cards.length, `${count} of ${cards.length} cards were exported`)
        const target = service.createDeck('Check import')
        const result = service.importText(text, target.id)
        assert(result.skipped === 0 && result.added + result.duplicates + result.updated === count, 'the exported cards could not be imported again')
      }
    ],
    [
      'Deck files broke',
      () => {
        const file = service.packDeck(media, deckId, { progress: true }, 'check')
        const { file: read, skipped } = readDeckFile(writeDeckFile(file))
        assert(skipped.length === 0 && read.cards.length === file.cards.length && file.cards.length === cards.length, 'a deck file does not hold the cards it was made from')
        planImport(store, media, read)
      }
    ],
    ...manifest.exportFormats.map((format): Part => [
      `Exporting as ${format.label} broke`,
      async () => {
        const { content, count } = await exportWithPlugin(service, hooks, manifest.id, format.id, null)
        assert(content.length > 0 && count >= cards.length, 'the file is empty')
      }
    ]),
    [
      'Backups broke',
      async () => {
        const file = join(scratch.dir, 'backup.db')
        await store.backup(file)
        const copy = new Store(file)
        try {
          assert(copy.integrity() === 'ok', 'the copy is damaged')
        } finally {
          copy.close()
        }
      }
    ],
    [
      'Its MCP tools are not usable',
      () => {
        for (const tool of manifest.mcpTools) z.toJSONSchema(z.object(argumentShape(tool)))
      }
    ],
    ['The database is not healthy after using the plug-in', () => assert(store.integrity() === 'ok', store.integrity())]
  ]
  return parts
}

/** Runs the checks of a plug-in; it never throws, and the result says what failed. */
export async function runPluginChecks(plugin: InstalledPlugin, options: CheckOptions = {}): Promise<PluginCheck> {
  const processMs = options.processMs ?? CHECK_TIMES.processMs
  const coreMs = options.coreMs ?? CHECK_TIMES.coreMs
  const hookMs = options.hookMs ?? CHECK_TIMES.hookMs
  const { manifest } = plugin
  const steps: CheckStep[] = []
  const held: { scratch: Scratch | null; candidate: PluginProcess | null } = { scratch: null, candidate: null }
  let canGoOn = true

  const step = async (name: CheckStep['name'], work: () => void | Promise<void>): Promise<void> => {
    if (!canGoOn) return
    const started = Date.now()
    try {
      await work()
      steps.push({ name, ok: true, ms: Date.now() - started })
    } catch (e) {
      canGoOn = false
      steps.push({ name, ok: false, error: reason(e), ms: Date.now() - started })
    }
  }

  try {
    await step('manifest', () => {
      try {
        readManifest(plugin.dir)
      } catch (e) {
        throw new Error(`The plug-in’s files are not valid: ${reason(e)}`, { cause: e })
      }
    })

    const runs = canGoOn && manifest.main !== undefined
    if (runs) held.scratch = makeScratch(options.scratchRoot ?? tmpdir())
    const v1 = manifest.methods.length > 0
    let hooks: ProcessHooks | null = null

    await step('process', async () => {
      const scratch = held.scratch
      if (!scratch || !runs) return
      const target: HookTarget = {
        id: manifest.id,
        name: manifest.name,
        manifest,
        call: (point, args, timeoutMs) => held.candidate!.call(point, args, { timeoutMs })
      }
      hooks = new ProcessHooks(() => [target], { strict: true, timeouts: { notify: hookMs, filter: hookMs, provide: hookMs } })
      const handlers = scratchHandlers(scratch.service, hooks)
      const running = new PluginProcess(plugin, {
        runtime: options.runtime,
        sandbox: options.sandbox,
        timeoutMs: processMs,
        idleMs: 0,
        env: { BRAINSPACE_PLUGIN_ID: manifest.id, BRAINSPACE_PLUGIN_DATA: scratch.settings.dir(manifest.id), BRAINSPACE_MEDIA_DIR: scratch.media.dir },
        onHost: hostHandler(manifest.id, {
          api: manifest.api,
          permissions: manifest.permissions,
          handlers: () => handlers,
          settings: scratch.settings,
          mediaDir: scratch.media.dir,
          mcp: () => null,
          changed: () => {},
          callPlugin: refuseCalls
        }),
        onEvent: () => {}
      })
      held.candidate = running
      try {
        await withDeadline(
          (async () => {
            if (v1) {
              for (const method of manifest.methods) await running.ready(method.id)
              return
            }
            const hello = (await running.call('$hello', [], { timeoutMs: processMs })) as { handlers?: unknown } | null
            const offered = Array.isArray(hello?.handlers) ? (hello.handlers as unknown[]) : []
            const missing = BACKEND_POINTS.filter((point) => manifest.extends.includes(point) && !offered.includes(point))
            if (missing.length) throw new Error(`It says it hooks into ${missing.join(', ')} but does not answer ${missing.length === 1 ? 'it' : 'them'}`)
            const unanswered = manifest.exports.filter((name) => !offered.includes(name))
            if (unanswered.length) throw new Error(`It says it exports ${unanswered.join(', ')} but does not answer ${unanswered.length === 1 ? 'it' : 'them'}`)
          })(),
          processMs,
          () => `${manifest.name} did not answer in time`
        )
      } catch (e) {
        throw new Error(`The script did not start properly: ${reason(e)}`, { cause: e })
      }
    })

    await step('core', async () => {
      const scratch = held.scratch
      if (!scratch || !runs || v1 || !hooks) return
      let current = ''
      const battery = (async () => {
        for (const [problem, run] of batteryParts(plugin, scratch, hooks)) {
          current = problem
          try {
            await run()
          } catch (e) {
            throw new Error(`${problem}: ${reason(e)}`, { cause: e })
          }
        }
      })()
      await withDeadline(battery, coreMs, () => `${current || 'The check'} did not finish in ${Math.round(coreMs / 1000)} seconds`)
    })
  } catch (e) {
    steps.push({ name: 'core', ok: false, error: `The check itself failed: ${reason(e)}`, ms: 0 })
  } finally {
    held.candidate?.stop()
    held.scratch?.close()
  }

  const failed = steps.find((s) => !s.ok)
  return { at: Date.now(), ok: !failed, steps, ...(failed ? { error: failed.error } : {}) }
}
