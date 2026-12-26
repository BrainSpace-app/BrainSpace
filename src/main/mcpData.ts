import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, isAbsolute } from 'node:path'
import { z } from 'zod'
import type { CardTypeSettings } from '../shared/cardTypes'
import type { ExternalChange, ImportResult } from '../shared/api'
import type { PluginInfo } from '../shared/plugins'
import type { SyncPlaceStatus, SyncStatus } from '../shared/sync'
import { CARD_TYPE_SETTING, VARIANT_TYPES, cardTypesStatus, readCardTypeSettings } from '../shared/cardTypes'
import { EXTENSION, readDeckFile, writeDeckFile } from './deckFile'
import type { MediaStore } from './media'
import type { Service } from './service'

// MCP tools for getting data in and out of BrainSpace, and for a few things the app shows in its settings. The ones that
// read or write files of the computer are left out of the internal server for plug-ins, as add_image is.

/** What the tools need from the main process. */
export interface DataAccess {
  /** A copy of the database without the sync's secrets, at `path`. */
  backup: (path: string) => Promise<void>
  /** An Anki package (.apkg, .colpkg), one at a time. */
  importAnki: (file: string) => Promise<ImportResult>
  appVersion: () => Promise<string>
  /** Syncing across devices, as set up in Settings. */
  sync: { status: () => SyncStatus; now: () => Promise<SyncStatus> }
  /** The plug-ins that are installed. */
  plugins: { list: () => PluginInfo[]; setEnabled: (id: string, on: boolean) => Promise<void> }
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(typeof value === 'object' && value !== null && { structuredContent: (Array.isArray(value) ? { items: value } : value) as Record<string, unknown> })
})

/** The longest CSV text a tool answers with; longer goes to a file. */
const MAX_CSV_CHARS = 400_000

const outFile = (path: string, extension: string, overwrite = false): string => {
  if (!isAbsolute(path)) throw new Error('Give an absolute path on this computer')
  if (extname(path).toLowerCase() !== `.${extension}`) throw new Error(`The file name must end with .${extension}`)
  if (existsSync(path) && !overwrite) throw new Error(`"${path}" exists already; choose another name or set overwrite`)
  return path
}
const inFile = (path: string, extensions: readonly string[]): string => {
  if (!isAbsolute(path) || !existsSync(path) || !statSync(path).isFile()) throw new Error(`Not a file on this computer: ${path}`)
  if (!extensions.includes(extname(path).slice(1).toLowerCase())) throw new Error(`Not a ${extensions.map((e) => `.${e}`).join(' or ')} file`)
  return path
}

export function registerDataTools(
  server: Pick<McpServer, 'registerTool'>,
  service: Service,
  media: MediaStore,
  data: DataAccess | undefined,
  changed: (change: ExternalChange) => void,
  { files }: { files: boolean }
): void {
  const read = { readOnlyHint: true }
  const writesFile = { readOnlyHint: false, destructiveHint: true }
  const deckId = z.number().int().describe('A deck id, from list_decks')

  server.registerTool(
    'export_csv',
    {
      description: `The cards of a deck (with its subdecks), or of all decks, as CSV text: front, back, tags, deck, and the card types when there are some. Longer than ${MAX_CSV_CHARS} characters, it is cut: give a path (an .csv file on this computer, not for plug-ins' assistants) to write all of it there.`,
      inputSchema: { deck_id: deckId.optional().describe('Leave out for all decks'), path: z.string().optional(), overwrite: z.boolean().optional() },
      annotations: files ? writesFile : read
    },
    ({ deck_id, path, overwrite }) => {
      const { text: csv, count } = service.exportText(deck_id ?? null)
      if (path) {
        if (!files) throw new Error('Writing a file is not available here')
        writeFileSync(outFile(path, 'csv', overwrite), '﻿' + csv, 'utf8')
        return text({ cards: count, path })
      }
      return text({ cards: count, truncated: csv.length > MAX_CSV_CHARS, csv: csv.slice(0, MAX_CSV_CHARS) })
    }
  )

  server.registerTool(
    'import_csv',
    {
      description:
        'Import cards from CSV text into a deck: a header row with front and back columns (and tags, deck, types) or the columns front, back, tags, deck. Exact duplicates are skipped. Returns what was added.',
      inputSchema: { csv: z.string().min(1), deck_id: deckId.describe('The deck cards without a deck column of their own go into') },
      annotations: { destructiveHint: false }
    },
    ({ csv, deck_id }) => {
      const result = service.importText(csv, deck_id)
      changed({ summary: `Imported ${result.added} cards from CSV` })
      return text(result)
    }
  )

  if (files && data) {
    server.registerTool(
      'export_deck_file',
      {
        description: 'Save a deck (with its subdecks, images and, if you like, progress) as a deck file (.bsdeck) at a path on this computer, to share it.',
        inputSchema: { deck_id: deckId, path: z.string().describe('An absolute path ending in .bsdeck'), progress: z.boolean().optional().describe('Include scheduling, history and suspension; default false'), overwrite: z.boolean().optional() },
        annotations: writesFile
      },
      async ({ deck_id, path, progress, overwrite }) => {
        const target = outFile(path, EXTENSION, overwrite)
        const file = service.packDeck(media, deck_id, { progress: progress === true }, await data.appVersion())
        writeFileSync(target, writeDeckFile(file))
        return text({ cards: file.cards.length, path: target })
      }
    )

    server.registerTool(
      'import_deck_file',
      {
        description: 'Import a deck file (.bsdeck) from this computer, with its progress where there is none here. Returns what it added and an undo token for undo_change.',
        inputSchema: { path: z.string(), parent_deck_id: deckId.nullable().optional().describe('Put a new deck below this deck; leave out for the top level') },
        annotations: { destructiveHint: false }
      },
      async ({ path, parent_deck_id }) => {
        const { file } = readDeckFile(readFileSync(inFile(path, [EXTENSION])))
        const result = await service.importDeckFile(media, file, { progress: true, deleteRemoved: [], takeTheirs: [], parentId: parent_deck_id ?? null })
        changed({ summary: `Imported the deck file "${path.split('/').at(-1)}"`, undoToken: result.undoToken })
        return text(result)
      }
    )

    server.registerTool(
      'import_anki',
      {
        description: 'Import an Anki package (.apkg or .colpkg, at most 2 GB) from this computer: decks, cards, progress and images. One at a time; it can take a while.',
        inputSchema: { path: z.string() },
        annotations: { destructiveHint: false }
      },
      async ({ path }) => {
        const result = await data.importAnki(inFile(path, ['apkg', 'colpkg']))
        changed({ summary: `Imported ${result.added} cards from an Anki package` })
        return text(result)
      }
    )

    server.registerTool(
      'backup_database',
      {
        description: 'Save a copy of the whole database (cards, history, settings; without the sync\'s secrets) as a .db file at a path on this computer.',
        inputSchema: { path: z.string().describe('An absolute path ending in .db'), overwrite: z.boolean().optional() },
        annotations: writesFile
      },
      async ({ path, overwrite }) => {
        const target = outFile(path, 'db', overwrite)
        await data.backup(target)
        return text({ path: target })
      }
    )
  }

  // single cards
  server.registerTool(
    'forget_cards',
    {
      description: 'Forget & relearn single cards: they start again as new cards, their review history stays. Ask the user first. Can be taken back with undo_change and the undo_token.',
      inputSchema: { card_ids: z.array(z.number().int()).min(1).max(1000) },
      annotations: { destructiveHint: true }
    },
    ({ card_ids }) => {
      for (const id of card_ids) service.getCard(id)
      const undoToken = service.resetCards(card_ids)
      changed({ summary: `Made ${card_ids.length} card${card_ids.length === 1 ? '' : 's'} new again`, undoToken })
      return text({ cards_reset: card_ids.length, undo_token: undoToken })
    }
  )

  server.registerTool(
    'reschedule_card',
    {
      description: 'Move the day a card that is being studied is due: to a date ("2026-12-24"), a date and time, or a number of days from now. Cards that are new have no due date: study them first.',
      inputSchema: { card_id: z.number().int(), due: z.union([z.string().describe('A date or date and time'), z.number().min(0).max(3650).describe('Days from now')]) },
      annotations: { destructiveHint: false }
    },
    ({ card_id, due }) => {
      const card = service.getCard(card_id)
      if (card.kind === 'new') throw new Error('A new card has no due date yet')
      const at = typeof due === 'number' ? Date.now() + due * 86_400_000 : Date.parse(due)
      if (!Number.isFinite(at)) throw new Error(`Not a date: ${String(due)}`)
      service.adjustDue(card_id, at)
      changed({ summary: `Moved the due date of a card to ${new Date(at).toISOString().slice(0, 10)}` })
      return text({ card_id, due: new Date(at).toISOString() })
    }
  )

  server.registerTool(
    'list_tags',
    {
      description: 'All tags of the cards of a deck (with subdecks) or of all decks, with how many cards have each, the most used first.',
      inputSchema: { deck_id: deckId.optional() },
      annotations: read
    },
    ({ deck_id }) => text(service.tagCounts(deck_id ?? null).map(([tag, cards]) => ({ tag, cards })))
  )

  // the card graph's topics
  server.registerTool(
    'card_topics',
    {
      description:
        'The topics of the card graph of a deck (with subdecks) or of all decks: the groups of cards that are alike by their words, each with its most telling words, its size and a few of its cards. For seeing what a deck is about, and where cards overlap.',
      inputSchema: { deck_id: deckId.optional().describe('Leave out for all decks'), samples: z.number().int().min(0).max(10).optional().describe('Cards shown per topic; default 3') },
      annotations: read
    },
    ({ deck_id, samples }) => {
      const graph = service.cardGraph(deck_id ?? null)
      const per = samples ?? 3
      return text({
        cards: graph.nodes.length,
        topics: graph.topics.map((t) => ({
          topic: t.id,
          words: t.words,
          cards: t.size,
          examples: graph.nodes.flatMap((n) => n.kind === 'card' && n.topic === t.id ? [{ card_id: n.id, front: n.label }] : []).slice(0, per)
        })),
        loose_cards: graph.nodes.filter((n) => n.topic === null).length
      })
    }
  )

  // settings the app shows
  const cardTypes = () => {
    const s = readCardTypeSettings(service.settings()[CARD_TYPE_SETTING])
    return { ...s, status: cardTypesStatus(s) }
  }

  server.registerTool(
    'get_card_type_settings',
    { description: 'The learner\'s card type settings: whether card types are on, which types come up while studying, typed answers for any card, AI checks of typed answers, and AI making card types for new cards.', annotations: read },
    () => text(cardTypes())
  )

  server.registerTool(
    'update_card_type_settings',
    {
      description: 'Change the card type settings; only what you give changes. Ask the user first: it changes how all their cards are studied.',
      inputSchema: {
        on: z.boolean().optional(),
        enabled: z.array(z.enum(VARIANT_TYPES)).optional().describe('The types that come up while studying'),
        type_any_card: z.boolean().optional(),
        ai_checks: z.boolean().optional().describe('Let an AI plug-in judge typed answers'),
        auto_ai: z.boolean().optional().describe('Make card types with AI for every card added in the app')
      },
      annotations: { destructiveHint: false, idempotentHint: true }
    },
    ({ on, enabled, type_any_card, ai_checks, auto_ai }) => {
      const now = readCardTypeSettings(service.settings()[CARD_TYPE_SETTING])
      const next: CardTypeSettings = {
        ...now,
        on: on ?? now.on,
        enabled: enabled ?? now.enabled,
        typeAnyCard: type_any_card ?? now.typeAnyCard,
        claudeChecks: ai_checks ?? now.claudeChecks,
        autoAi: auto_ai ?? now.autoAi
      }
      service.setSetting(CARD_TYPE_SETTING, next)
      changed({ summary: 'Changed the card type settings' })
      return text(cardTypes())
    }
  )

  server.registerTool(
    'get_fsrs_status',
    {
      description: 'Whether the scheduling (FSRS) is fitted to how the learner remembers, and the last fit: from how many answers, when, and whether it is used or the default parameters predicted as well.',
      annotations: read
    },
    () => {
      const fit = service.fsrsFit()
      return text({ fitting_enabled: fit.enabled, last_fit: fit.last && { answers: fit.last.answers, fitted_at: new Date(fit.last.fittedAt).toISOString(), used: fit.last.used } })
    }
  )

  // sync and plug-ins
  const placeState = (s: SyncPlaceStatus) => ({
    state: s.state,
    target: s.target &&
      (s.target.kind === 'folder'
        ? { kind: 'folder', path: s.target.path }
        : s.target.kind === 'plugin'
          ? { kind: 'plugin', plugin: s.target.pluginId, label: s.target.label }
          : { kind: s.target.kind, url: s.target.url, user: s.target.user }),
    encrypted: s.encrypted,
    last_sync: s.lastSync === null ? null : new Date(s.lastSync).toISOString(),
    changes_waiting: s.pending,
    error: s.error,
    unreadable_files: s.unreadable,
    left_out: s.skipped,
    // after a start on a device without a keychain, the password has to be entered in the app
    needs_password_in_the_app: s.locked
  })
  const syncState = (s: SyncStatus) => ({ cloud: placeState(s.cloud), server: placeState(s.server) })
  const syncError = (s: SyncStatus): string | null => s.cloud.error ?? s.server.error

  server.registerTool(
    'get_sync_status',
    {
      description:
        'Whether syncing across devices is set up, for cloud storage (a folder, a WebDAV server or a plug-in\'s storage) and for a BrainSpace sync server: for each its state, when it last worked, whether changes wait, and its last error. Passwords are never shown.',
      annotations: read
    },
    () => text(data ? syncState(data.sync.status()) : { state: 'unknown' })
  )

  server.registerTool(
    'list_plugins',
    {
      description: 'The installed plug-ins: id, name, version, author, what it does, whether it is switched on, its status, what it extends, what it may do (permissions), the MCP tools it adds and the errors it caused.',
      annotations: read
    },
    () =>
      text(
        (data?.plugins.list() ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          version: p.version,
          author: p.author,
          description: p.description,
          enabled: p.enabled,
          status: p.status,
          extends: p.extends,
          permissions: p.permissions,
          mcp_tools: p.mcpTools,
          recent_errors: p.runtimeErrors.slice(-3)
        }))
      )
  )

  // these act on the computer and its code, so not for the plug-ins' own assistants
  if (files && data) {
    server.registerTool(
      'sync_now',
      { description: 'Sync now, as the Sync now button in Settings does, and say how it went. Needs sync to be set up and unlocked.', annotations: { destructiveHint: true, idempotentHint: true } },
      async () => {
        const status = await data.sync.now()
        const error = syncError(status)
        changed({ summary: error ? `Sync failed: ${error}` : 'Synced' })
        return text(syncState(status))
      }
    )

    server.registerTool(
      'set_plugin_enabled',
      {
        description: 'Switch a plug-in on or off, as in Settings. A plug-in runs code with the permissions that list_plugins shows: ask the user before switching one on.',
        inputSchema: { plugin_id: z.string().min(1), enabled: z.boolean() },
        annotations: { destructiveHint: true, idempotentHint: true }
      },
      async ({ plugin_id, enabled }) => {
        if (!data.plugins.list().some((p) => p.id === plugin_id)) throw new Error(`There is no plug-in "${plugin_id}"; list_plugins shows them`)
        await data.plugins.setEnabled(plugin_id, enabled)
        changed({ summary: `Switched the plug-in "${plugin_id}" ${enabled ? 'on' : 'off'}` })
        const now = data.plugins.list().find((p) => p.id === plugin_id)
        return text({ id: plugin_id, enabled: now?.enabled ?? enabled, status: now?.status })
      }
    )
  }
}
