// Plug-ins: what a plug-in's manifest (plugin.json) says, which parts of the app it may extend, and what the app tells
// the user about it. Shared by the main process (which runs and checks plug-ins) and the window (which shows them).
import { normalizeAccelerator } from './pluginShortcuts'
import { parseBackgrounds, type PluginBackground } from './pluginBackgrounds'
import { parseThemes, type PluginTheme } from './pluginThemes'

/** The version of the plug-in interface a plug-in is written for. */
export const PLUGIN_API = 2

/** Where a plug-in can hook in, with what the manager says about it. */
export const EXTENSION_POINTS = {
  // the window: a plug-in's module registers these when it loads
  page: 'A page of its own, for example a new study mode',
  nav: 'An entry in the sidebar',
  panel: 'A panel beside the page, opened from the top bar',
  'dashboard.block': 'A widget on Home or in a space',
  'stats.block': 'A block among the statistics of a deck',
  'deck.action': 'A button on the deck dashboard',
  'deck.menu': 'An item in the menu of a deck',
  'card.menu': 'An item in the menu of a card',
  'editor.toolbar': 'A tool in the card editor’s toolbar',
  'note.toolbar': 'A tool in the notes editor’s toolbar',
  'card.render': 'Changes how a card is shown',
  'card.type': 'A new kind of card type to study and edit',
  settings: 'A settings section of its own',
  'menu.item': 'An item in the app’s Plug-ins menu, with an optional shortcut',
  theme: 'A color theme to choose in Settings',
  'space.background': 'A background to choose for a space',
  // the main process: a plug-in's script answers these
  'study.rating': 'Changes the rating of an answer before it is recorded',
  'study.beforeAnswer': 'Is told before an answer is recorded',
  'study.afterAnswer': 'Is told after an answer was recorded',
  'study.outcome': 'Adjusts what the scheduler decides after an answer',
  'study.judgeTypedAnswer': 'Judges typed answers that are not an exact match',
  'cards.suggestVariants': 'Suggests card types for a card',
  'cards.changed': 'Is told when cards were added, edited, moved or deleted',
  'decks.changed': 'Is told when decks were created, renamed, moved, changed or deleted',
  'app.ready': 'Is told when it has been loaded and is running',
  'deck.opened': 'Is told when a deck (or all decks) is opened',
  'folder.opened': 'Is told when a folder or a space is opened',
  'study.ended': 'Is told when a study session ends',
  'import.format': 'Imports cards from a file format',
  'export.format': 'Exports cards to a file format',
  'mcp.tool': 'Adds tools to the MCP server',
  'graph.method': 'Compares cards in the card graph',
  'graph.view': 'Another view of the card graph, next to the built-in one',
  'sync.target': 'A storage the sync can use besides a folder or WebDAV'
} as const

export type ExtensionPoint = keyof typeof EXTENSION_POINTS

export const isExtensionPoint = (value: unknown): value is ExtensionPoint =>
  typeof value === 'string' && Object.hasOwn(EXTENSION_POINTS, value)

/** What a plug-in may do in BrainSpace (the enforced permissions, for calls of its script to the app) and what it says it does on the machine (not checked). */
export const PERMISSIONS = {
  'cards.read': 'Read your decks and cards',
  'cards.write': 'Change your decks and cards',
  'cards.delete': 'Delete your decks and cards',
  'notes.read': 'Read your notes',
  'notes.write': 'Write your notes, and create notes and folders',
  mcp: 'Use BrainSpace’s tools through its internal MCP server',
  cards: 'Says it reads and changes your decks and cards, and may read notes and write over their text',
  network: 'Says it connects to the internet',
  files: 'Says it reads and writes files on this computer',
  programs: 'Says it runs other programs on this computer'
} as const

const NET_PREFIX = 'net:'

export type NetPermission = `${typeof NET_PREFIX}${string}`

export type Permission = keyof typeof PERMISSIONS | NetPermission

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const NET_HOST = new RegExp(`^(?:${HOST_LABEL}\\.)+(?=[a-z])${HOST_LABEL}$`)
const LOCAL_NAME = /\.(localhost|local|internal)$/
const MAX_HOST = 253

export const isNetHost = (host: string): boolean => host.length <= MAX_HOST && NET_HOST.test(host) && !LOCAL_NAME.test(host)

export const netPermission = (host: string): NetPermission => `${NET_PREFIX}${host}`

const isNetPermission = (permission: string): permission is NetPermission => permission.startsWith(NET_PREFIX)

export const permissionLabel = (permission: Permission): string =>
  isNetPermission(permission) ? `Connect to ${permission.slice(NET_PREFIX.length)}` : PERMISSIONS[permission]

export const ENFORCED_PERMISSIONS = ['cards.read', 'cards.write', 'cards.delete', 'notes.read', 'notes.write', 'mcp'] as const

export type EnforcedPermission = (typeof ENFORCED_PERMISSIONS)[number]

export const isEnforcedPermission = (permission: Permission): permission is EnforcedPermission | NetPermission =>
  isNetPermission(permission) || (ENFORCED_PERMISSIONS as readonly Permission[]).includes(permission)

export const PERMISSIONS_BY_API: Record<number, readonly Permission[]> = {
  1: ['cards', 'network', 'files', 'programs'],
  2: [...ENFORCED_PERMISSIONS, 'network', 'files', 'programs']
}

export function grantedPermissions(api: number, permissions: readonly Permission[]): Permission[] {
  return api === 1 ? [...ENFORCED_PERMISSIONS, ...permissions] : [...permissions]
}

export function runsInSandbox(api: number, hasScript: boolean, permissions: readonly Permission[]): boolean {
  return hasScript && api >= 2 && permissions.every(isEnforcedPermission)
}

/** A tool a plug-in adds to the MCP server; its arguments are plain values. */
export interface McpToolSpec {
  name: string
  description: string
  /** Argument name → type; `?` after the type makes it optional, e.g. "number?". */
  arguments: Record<string, { type: 'string' | 'number' | 'boolean'; description: string; optional?: boolean }>
}

export interface ImportFormat {
  id: string
  label: string
  /** File extensions without the dot. */
  extensions: string[]
}

export interface ExportFormat {
  id: string
  label: string
  extension: string
}

/** A way to turn cards into vectors for the card graph (the "Meaning" plug-in). */
export interface EmbeddingMethod {
  id: string
  /** For the method picker, e.g. "Meaning (Sentence-BERT)". */
  label: string
  /** What it embeds; only text for now. */
  input: 'text'
  /** What preparing it downloads, in bytes (0 for nothing), to ask before. */
  download: number
}

/** An item in the app's Plug-ins menu; the plug-in's window module registers what it does (`register.menuItem`). */
export interface MenuItemSpec {
  id: string
  label: string
  /** In the app's accelerator form, e.g. "CommandOrControl+Shift+T"; see shared/pluginShortcuts.ts. */
  shortcut?: string
}

/** A kind of card type a plug-in offers; its window module registers how it is asked (`register.cardType`) and, optionally, edited. */
export interface CardTypeSpec {
  id: string
  label: string
}

/** A block among the statistics; the plug-in's window module registers what it shows (`register.statsBlock`). */
export interface StatsBlockSpec {
  id: string
  title: string
}

/** An alternative view of the card graph a plug-in offers; its window module registers how it is drawn (`register.graphView`). */
export interface GraphViewSpec {
  id: string
  label: string
}

/** A storage a plug-in offers for the sync; its script answers `sync.target` (main/pluginSync.ts). */
export interface SyncTargetSpec {
  id: string
  label: string
}

/** plugin.json */
export interface PluginManifest {
  id: string
  name: string
  version: string
  author: string
  description: string
  /** The plug-in interface the plug-in is written for. */
  api: number
  minAppVersion?: string
  /** The script run in its own process, relative to the plug-in's folder. */
  main?: string
  /** The module the window loads, and its styles. */
  ui?: string
  styles?: string
  /** A picture of the plug-in for the plug-in manager: a PNG, SVG or WebP file in its folder, at most 256 KB. */
  icon?: string
  /** What the plug-in hooks into. */
  extends: ExtensionPoint[]
  permissions: Permission[]
  mcpTools: McpToolSpec[]
  importFormats: ImportFormat[]
  exportFormats: ExportFormat[]
  methods: EmbeddingMethod[]
  menuItems: MenuItemSpec[]
  cardTypes: CardTypeSpec[]
  graphViews: GraphViewSpec[]
  statsBlocks: StatsBlockSpec[]
  /** Color themes for Settings; data only (shared/pluginThemes.ts). */
  themes: PluginTheme[]
  spaceBackgrounds: PluginBackground[]
  /** Storages the sync can use; the script answers `sync.target`. */
  syncTargets: SyncTargetSpec[]
  /** Stays running when idle; else it is stopped after a minute without requests. */
  keepAlive: boolean
  /** Ids of plug-ins that must be on and passed their checks before this one runs. */
  requires: string[]
  /** Names of the script's handlers that the plug-ins which require this one may call. */
  exports: string[]
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown, what: string): unknown[] => {
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new Error(`plugin.json: ${what} must be a list`)
  return v
}

export const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const NAME = /^[a-z][a-z0-9_]{0,39}$/
const EXPORT_NAME = /^[a-zA-Z][\w.-]{0,63}$/
const MAX_REQUIRES = 10
const MAX_EXPORTS = 50
const FILE_EXTENSION = /^[a-z0-9]+([._-][a-z0-9]+)*$/
const MAX_FILE_EXTENSION = 32
const MENU_ITEM_ID = /^[a-z][a-z0-9-]{0,39}$/
const MAX_MENU_ITEMS = 20
const MAX_MENU_LABEL = 60
export const CARD_TYPE_ID = /^[a-z][a-z0-9-]{0,39}$/
const MAX_CARD_TYPES = 10
const MAX_CARD_TYPE_LABEL = 60
export const SYNC_TARGET_ID = /^[a-z][a-z0-9-]{0,39}$/
const MAX_SYNC_TARGETS = 5
const MAX_SYNC_TARGET_LABEL = 60
export const GRAPH_VIEW_ID = CARD_TYPE_ID
const MAX_GRAPH_VIEWS = 10
const MAX_GRAPH_VIEW_LABEL = 40
export const STATS_BLOCK_ID = /^[a-z][a-z0-9-]{0,39}$/
export const PLUGIN_ICON_TYPES: Readonly<Record<string, string>> = { png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp' }
export const MAX_PLUGIN_ICON_BYTES = 256 * 1024

const MAX_STATS_BLOCKS = 10
const MAX_STATS_BLOCK_TITLE = 60

/** A relative path that stays inside the plug-in's folder. */
const relativePath = (value: unknown, what: string): string => {
  if (!isText(value)) throw new Error(`plugin.json: ${what} must be a file name`)
  if (value.startsWith('/') || /^[a-z]:/i.test(value) || value.split(/[\\/]/).includes('..')) {
    throw new Error(`plugin.json: the ${what} script must stay inside the plug-in’s folder`)
  }
  return value
}

const fileExtension = (value: string, format: string): string => {
  const extension = value.replace(/^\./, '').toLowerCase()
  if (extension.length > MAX_FILE_EXTENSION || !FILE_EXTENSION.test(extension)) {
    throw new Error(`plugin.json: “${value}” of the format “${format}” is not a file extension (a-z and 0-9, with single . _ - between them, at most ${MAX_FILE_EXTENSION} characters)`)
  }
  return extension
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]+)?$/
const isVersion = (value: unknown): value is string => typeof value === 'string' && VERSION.test(value)

export function appTooOld(minAppVersion: string | undefined, appVersion: string | null): boolean {
  const need = minAppVersion && VERSION.exec(minAppVersion)
  const have = appVersion && VERSION.exec(appVersion)
  if (!need || !have) return false
  for (let i = 1; i <= 3; i++) {
    const diff = Number(have[i]) - Number(need[i])
    if (diff !== 0) return diff < 0
  }
  return false
}

/** The manifest, or an error saying what is wrong with it. */
export function parseManifest(json: unknown): PluginManifest {
  if (!isObject(json)) throw new Error('plugin.json is not an object')
  const m = json
  if (!isText(m.id) || !PLUGIN_ID.test(m.id)) throw new Error('plugin.json needs an id of a-z, 0-9 and - (at most 40 characters)')
  if (!isText(m.name) || !isText(m.version)) throw new Error('plugin.json needs a name and a version')
  if (m.api === undefined) throw new Error(`plugin.json needs an api: the plug-in interface it is written for (${PLUGIN_API} for now)`)
  const api = m.api
  if (typeof api !== 'number' || !Number.isInteger(api) || api < 1) throw new Error('plugin.json: api must be a whole number')
  if (api > PLUGIN_API) throw new Error(`This plug-in needs a newer BrainSpace (plug-in interface ${api}, this one has ${PLUGIN_API})`)
  if (m.minAppVersion !== undefined && !isVersion(m.minAppVersion)) throw new Error('plugin.json: minAppVersion must be a version like 1.4.0')

  const main = m.main === undefined ? undefined : relativePath(m.main, 'main')
  const ui = m.ui === undefined ? undefined : relativePath(m.ui, 'ui')
  const styles = m.styles === undefined ? undefined : relativePath(m.styles, 'styles')
  const icon = m.icon === undefined ? undefined : relativePath(m.icon, 'icon')
  if (icon && !Object.hasOwn(PLUGIN_ICON_TYPES, icon.split('.').at(-1)!.toLowerCase())) throw new Error('plugin.json: the icon must be a .png, .svg or .webp file')

  const extendsList = list(m.extends, 'extends').map((point) => {
    if (!isExtensionPoint(point)) throw new Error(`plugin.json: “${String(point)}” is not a part of the app a plug-in can extend`)
    return point
  })
  const permissions = list(m.permissions, 'permissions').map((p): Permission => {
    if (typeof p === 'string' && isNetPermission(p)) {
      if (api < 2) throw new Error(`plugin.json: the permission “${p}” needs api 2`)
      if (!isNetHost(p.slice(NET_PREFIX.length))) {
        throw new Error(`plugin.json: the permission “${p}” must name one host on the internet, in lower case and without a wildcard, port or path, like net:api.example.com (no IP address, localhost, .local or .internal)`)
      }
      return p
    }
    if (typeof p !== 'string' || !Object.hasOwn(PERMISSIONS, p)) throw new Error(`plugin.json: unknown permission “${String(p)}”`)
    if (!PERMISSIONS_BY_API[api].includes(p as Permission)) {
      throw new Error(`plugin.json: the permission “${p}” is not part of api ${api} (it has ${PERMISSIONS_BY_API[api].join(', ')})`)
    }
    return p as Permission
  })

  const mcpTools = list(m.mcpTools, 'mcpTools').map((raw): McpToolSpec => {
    if (!isObject(raw) || !isText(raw.name) || !NAME.test(raw.name) || !isText(raw.description)) {
      throw new Error('plugin.json: each MCP tool needs a name (a-z, 0-9, _) and a description')
    }
    const args: McpToolSpec['arguments'] = {}
    for (const [key, spec] of Object.entries(isObject(raw.arguments) ? raw.arguments : {})) {
      if (!NAME.test(key) || !isObject(spec) || !['string', 'number', 'boolean'].includes(spec.type as string) || !isText(spec.description)) {
        throw new Error(`plugin.json: the argument “${key}” of the MCP tool “${raw.name}” needs a type and a description`)
      }
      args[key] = { type: spec.type as 'string' | 'number' | 'boolean', description: spec.description, optional: spec.optional === true }
    }
    return { name: raw.name, description: raw.description, arguments: args }
  })
  const importFormats = list(m.importFormats, 'importFormats').map((raw): ImportFormat => {
    if (!isObject(raw) || !isText(raw.id) || !isText(raw.label) || !Array.isArray(raw.extensions) || !raw.extensions.every(isText)) {
      throw new Error('plugin.json: each import format needs an id, a label and extensions')
    }
    return { id: raw.id, label: raw.label, extensions: raw.extensions.map((e) => fileExtension(e, raw.id as string)) }
  })
  const exportFormats = list(m.exportFormats, 'exportFormats').map((raw): ExportFormat => {
    if (!isObject(raw) || !isText(raw.id) || !isText(raw.label) || !isText(raw.extension)) {
      throw new Error('plugin.json: each export format needs an id, a label and an extension')
    }
    return { id: raw.id, label: raw.label, extension: fileExtension(raw.extension, raw.id) }
  })
  const methods = list(m.methods, 'methods').map((raw): EmbeddingMethod => {
    if (!isObject(raw) || !isText(raw.id) || !isText(raw.label) || raw.input !== 'text' || typeof raw.download !== 'number' || !(raw.download >= 0)) {
      throw new Error('Each method in plugin.json needs an id, a label, input "text" and a download size')
    }
    return { id: raw.id, label: raw.label, input: 'text', download: raw.download }
  })

  const menuItemList = list(m.menuItems, 'menuItems')
  if (menuItemList.length > MAX_MENU_ITEMS) throw new Error(`plugin.json: menuItems may list at most ${MAX_MENU_ITEMS} items`)
  const menuItems = menuItemList.map((raw): MenuItemSpec => {
    if (!isObject(raw) || typeof raw.id !== 'string' || !MENU_ITEM_ID.test(raw.id)) {
      throw new Error('plugin.json: each menu item needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
    }
    if (!isText(raw.label) || raw.label.length > MAX_MENU_LABEL) throw new Error(`plugin.json: the menu item “${raw.id}” needs a label of at most ${MAX_MENU_LABEL} characters`)
    if (raw.shortcut === undefined) return { id: raw.id, label: raw.label }
    if (typeof raw.shortcut !== 'string' || !normalizeAccelerator(raw.shortcut)) {
      throw new Error(`plugin.json: the shortcut of the menu item “${raw.id}” must be modifiers and one key, with CommandOrControl (Alt and Option are not offered), like CommandOrControl+Shift+T`)
    }
    return { id: raw.id, label: raw.label, shortcut: raw.shortcut }
  })
  if (new Set(menuItems.map((item) => item.id)).size !== menuItems.length) throw new Error('plugin.json: menuItems lists an id twice')

  const themes = parseThemes(m.themes)
  const spaceBackgrounds = parseBackgrounds(m.spaceBackgrounds)
  if (!main && !ui && !themes.length && !spaceBackgrounds.length) throw new Error('plugin.json needs a main script, a ui module, themes, spaceBackgrounds, or a mix')

  const cardTypeList = list(m.cardTypes, 'cardTypes')
  if (cardTypeList.length > MAX_CARD_TYPES) throw new Error(`plugin.json: cardTypes may list at most ${MAX_CARD_TYPES} card types`)
  const cardTypes = cardTypeList.map((raw): CardTypeSpec => {
    if (!isObject(raw) || typeof raw.id !== 'string' || !CARD_TYPE_ID.test(raw.id)) {
      throw new Error('plugin.json: each card type needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
    }
    if (!isText(raw.label) || raw.label.length > MAX_CARD_TYPE_LABEL) throw new Error(`plugin.json: the card type “${raw.id}” needs a label of at most ${MAX_CARD_TYPE_LABEL} characters`)
    return { id: raw.id, label: raw.label }
  })
  if (new Set(cardTypes.map((type) => type.id)).size !== cardTypes.length) throw new Error('plugin.json: cardTypes lists an id twice')
  if (cardTypes.length && !ui) throw new Error('plugin.json: card types need a ui module')

  const statsBlockList = list(m.statsBlocks, 'statsBlocks')
  if (statsBlockList.length > MAX_STATS_BLOCKS) throw new Error(`plugin.json: statsBlocks may list at most ${MAX_STATS_BLOCKS} blocks`)
  const statsBlocks = statsBlockList.map((raw): StatsBlockSpec => {
    if (!isObject(raw) || typeof raw.id !== 'string' || !STATS_BLOCK_ID.test(raw.id)) {
      throw new Error('plugin.json: each statistics block needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
    }
    if (!isText(raw.title) || raw.title.length > MAX_STATS_BLOCK_TITLE) throw new Error(`plugin.json: the statistics block “${raw.id}” needs a title of at most ${MAX_STATS_BLOCK_TITLE} characters`)
    return { id: raw.id, title: raw.title }
  })
  if (new Set(statsBlocks.map((block) => block.id)).size !== statsBlocks.length) throw new Error('plugin.json: statsBlocks lists an id twice')
  if (statsBlocks.length && !ui) throw new Error('plugin.json: statistics blocks need a ui module')

  const graphViewList = list(m.graphViews, 'graphViews')
  if (graphViewList.length > MAX_GRAPH_VIEWS) throw new Error(`plugin.json: graphViews may list at most ${MAX_GRAPH_VIEWS} views`)
  const graphViews = graphViewList.map((raw): GraphViewSpec => {
    if (!isObject(raw) || typeof raw.id !== 'string' || !GRAPH_VIEW_ID.test(raw.id)) {
      throw new Error('plugin.json: each graph view needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
    }
    if (!isText(raw.label) || raw.label.length > MAX_GRAPH_VIEW_LABEL) throw new Error(`plugin.json: the graph view “${raw.id}” needs a label of at most ${MAX_GRAPH_VIEW_LABEL} characters`)
    return { id: raw.id, label: raw.label }
  })
  if (new Set(graphViews.map((view) => view.id)).size !== graphViews.length) throw new Error('plugin.json: graphViews lists an id twice')
  if (graphViews.length && !ui) throw new Error('plugin.json: graph views need a ui module')

  const syncTargetList = list(m.syncTargets, 'syncTargets')
  if (syncTargetList.length > MAX_SYNC_TARGETS) throw new Error(`plugin.json: syncTargets may list at most ${MAX_SYNC_TARGETS} targets`)
  const syncTargets = syncTargetList.map((raw): SyncTargetSpec => {
    if (!isObject(raw) || typeof raw.id !== 'string' || !SYNC_TARGET_ID.test(raw.id)) {
      throw new Error('plugin.json: each sync target needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
    }
    if (!isText(raw.label) || raw.label.length > MAX_SYNC_TARGET_LABEL) throw new Error(`plugin.json: the sync target “${raw.id}” needs a label of at most ${MAX_SYNC_TARGET_LABEL} characters`)
    return { id: raw.id, label: raw.label }
  })
  if (new Set(syncTargets.map((target) => target.id)).size !== syncTargets.length) throw new Error('plugin.json: syncTargets lists an id twice')
  if (syncTargets.length && !main) throw new Error('plugin.json: sync targets need a main script')

  const requires = list(m.requires, 'requires')
  if (requires.length > MAX_REQUIRES) throw new Error(`plugin.json: requires may list at most ${MAX_REQUIRES} plug-ins`)
  for (const required of requires) {
    if (typeof required !== 'string' || !PLUGIN_ID.test(required)) throw new Error(`plugin.json: “${String(required)}” in requires is not a plug-in id`)
    if (required === m.id) throw new Error('plugin.json: a plug-in cannot require itself')
  }
  if (new Set(requires).size !== requires.length) throw new Error('plugin.json: requires lists a plug-in twice')
  const exportList = list(m.exports, 'exports')
  if (exportList.length > MAX_EXPORTS) throw new Error(`plugin.json: exports may list at most ${MAX_EXPORTS} names`)
  for (const name of exportList) {
    if (typeof name !== 'string' || !EXPORT_NAME.test(name)) throw new Error(`plugin.json: “${String(name)}” in exports is not a handler name (letters, digits, _ . -, at most 64 characters)`)
  }

  // what a plug-in offers implies what it extends, so that the manager always shows the whole of it
  const implied: ExtensionPoint[] = [
    ...(mcpTools.length ? (['mcp.tool'] as const) : []),
    ...(importFormats.length ? (['import.format'] as const) : []),
    ...(exportFormats.length ? (['export.format'] as const) : []),
    ...(methods.length ? (['graph.method'] as const) : []),
    ...(menuItems.length ? (['menu.item'] as const) : []),
    ...(cardTypes.length ? (['card.type'] as const) : []),
    ...(graphViews.length ? (['graph.view'] as const) : []),
    ...(statsBlocks.length ? (['stats.block'] as const) : []),
    ...(themes.length ? (['theme'] as const) : []),
    ...(spaceBackgrounds.length ? (['space.background'] as const) : []),
    ...(syncTargets.length ? (['sync.target'] as const) : [])
  ]
  if (methods.length && !main) throw new Error('plugin.json: methods need a main script')
  if (mcpTools.length && !main) throw new Error('plugin.json: MCP tools need a main script')

  return {
    id: m.id,
    name: m.name,
    version: m.version,
    author: typeof m.author === 'string' ? m.author : '',
    description: typeof m.description === 'string' ? m.description : '',
    api,
    ...(m.minAppVersion !== undefined && { minAppVersion: m.minAppVersion }),
    main,
    ui,
    styles,
    icon,
    extends: [...new Set([...extendsList, ...implied])],
    permissions: [...new Set(permissions)],
    mcpTools,
    importFormats,
    exportFormats,
    methods,
    menuItems,
    cardTypes,
    graphViews,
    statsBlocks,
    themes,
    spaceBackgrounds,
    syncTargets,
    keepAlive: m.keepAlive === true,
    requires: requires as string[],
    exports: [...new Set(exportList as string[])]
  }
}

/** One step of the checks a plug-in goes through each time it loads. */
export type CheckStepName = 'manifest' | 'process' | 'core' | 'window'

export interface CheckStep {
  name: CheckStepName
  ok: boolean
  /** What failed, in words for the user. */
  error?: string
  ms: number
}

export interface PluginCheck {
  /** When the check ended (epoch ms). */
  at: number
  ok: boolean
  steps: CheckStep[]
  /** Why the plug-in was turned off, when it was. */
  error?: string
}

export const CHECK_STEP_LABELS: Record<CheckStepName, string> = {
  manifest: 'Plug-in file is valid',
  process: 'Starts without crashing',
  core: 'Studying, cards, decks, import/export and the database still work',
  window: 'The window loads it without crashing'
}

/** Where a plug-in is: the manager's status column. */
export type PluginStatus = 'ok' | 'checking' | 'failed' | 'disabled' | 'waiting'

/** What the window knows about an installed plug-in. */
export interface PluginInfo {
  id: string
  name: string
  version: string
  author: string
  description: string
  api: number
  /** The plug-in's `icon` as a `data:` address, or null when it has none or the file cannot be shown. */
  icon: string | null
  extends: ExtensionPoint[]
  permissions: Permission[]
  /** The user's switch. */
  enabled: boolean
  status: PluginStatus
  /** The result of the latest check, null before the first. */
  check: PluginCheck | null
  /** Errors the plug-in caused while it ran, the latest last. */
  runtimeErrors: string[]
  mcpTools: string[]
  importFormats: ImportFormat[]
  exportFormats: ExportFormat[]
  /** `shortcut` is null when the plug-in gave none or it was refused: it equals one of the app's or of another plug-in's item (shared/pluginShortcuts.ts). */
  menuItems: { id: string; label: string; shortcut: string | null }[]
  cardTypes: CardTypeSpec[]
  graphViews: GraphViewSpec[]
  statsBlocks: StatsBlockSpec[]
  /** The themes it offers. */
  themes: { id: string; label: string }[]
  spaceBackgrounds?: { id: string; label: string }[]
  /** The storages it offers the sync. */
  syncTargets: SyncTargetSpec[]
  hasUi: boolean
  hasBackend: boolean
  requires: string[]
  exports: string[]
  /** The requirements that are not live, while the plug-in is on and waits for them (status "waiting"); else empty. */
  waitingFor: string[]
  /** Why it waits, in words for the user; null when it does not. */
  waitingReason: string | null
  /** Ids of the installed plug-ins that require this one. */
  neededBy: string[]
}

/** What the window loads for a plug-in that passed the checks. */
export interface PluginUiSource {
  id: string
  version: string
  /** Changes when the plug-in's files change, so that the window loads the new ones. */
  revision: string
  /** The module's file in the plug-in's folder, as the manifest names it; `pluginUiFile` gives its text. */
  module: string
  styles: string | null
  extends: ExtensionPoint[]
  /** Plug-ins whose window modules must be loaded before this one; all of them are live. */
  requires: string[]
}

/** A plug-in that was turned off, for the note the user gets. */
export interface PluginNotice {
  id: string
  name: string
  /** Why, in words for the user. */
  reason: string
  at: number
}

/** The ways a window module and the app talk about plug-ins; event names of main → window. */
export const PLUGIN_EVENTS = {
  changed: 'plugins:changed',
  notice: 'plugins:notice',
  /** { id, name, payload } from a plug-in's script to its window module. */
  message: 'plugins:message',
  /** { pluginId, itemId } when one of a plug-in's menu items was chosen in the application menu. */
  menuItem: 'plugins:menuItem'
} as const

/** The answers a plug-in's script gives to the hooks of the study flow. */
export interface AnswerEvent {
  cardId: number
  deckId: number
  rating: number
  takenMs: number
}

/** `study.afterAnswer`: the answer as recorded; `originalRating` is what was given, when `study.rating` changed it. */
export interface AnsweredEvent extends AnswerEvent {
  originalRating?: number
  leech: boolean
  suspended: boolean
  due: number
}

/** `cards.changed`: sent once per change, after it happened. `source` is the plug-in that made it; that plug-in is not told. */
export interface CardsChangedEvent {
  kind: 'added' | 'updated' | 'deleted' | 'moved' | 'suspended' | 'bookmarked' | 'reset' | 'variants'
  cardIds: number[]
  deckId?: number
  source?: string
}

/** `decks.changed`: sent once per change, after it happened. */
export interface DecksChangedEvent {
  kind: 'created' | 'renamed' | 'moved' | 'deleted' | 'options' | 'look' | 'forgotten'
  deckId: number
  source?: string
}

/** `app.ready`: sent to a plug-in once its script passed the checks and is live. */
export interface AppReadyEvent {
  reason: 'start' | 'install' | 'reload' | 'enable'
}

/** `deck.opened`: the window opened a deck; null is All decks. */
export interface DeckOpenedEvent {
  deckId: number | null
}

/** `folder.opened`: the window opened the page of a folder or a space (a space is a folder; `space` says which). `path` is the notes path. */
export interface FolderOpenedEvent {
  path: string
  space: boolean
}

/** `study.ended`: a study session ended after `answered` cards. `deckId` is null when a list of decks (a folder or a space) was studied; `deckIds` are the decks studied. */
export interface StudyEndedEvent {
  deckId: number | null
  deckIds: number[]
  answered: number
}

/** What the scheduler decided after an answer; `study.outcome` may adjust it. */
export interface AnswerOutcome {
  cardId: number
  /** When the card is due next, epoch ms. */
  due: number
  /** Days until due, for cards in review. A plug-in may answer with whole days instead of `due`. */
  intervalDays: number | null
  /** Set by a plug-in that wants the card suspended after the answer. */
  suspend?: true
}

/** A card's learning progress as a plug-in's import gives it; the app turns it into its own schedule. */
export interface PluginProgress {
  state: 'new' | 'learning' | 'review'
  /** Epoch ms. Without it: a learning card is due now, a review card after `intervalDays`. */
  due?: number
  /** Without it: 1 for a learning or review card. */
  reps?: number
  lapses?: number
  /** For a review card: the interval it was last scheduled with. */
  intervalDays?: number
  /** Epoch ms. */
  lastReview?: number
  suspended?: boolean
}

/** A plug-in's import: cards to add, with the images they show. */
export interface PluginImport {
  /** The deck to add them to, by path; null: the deck the user chose. */
  deck?: string | null
  cards: {
    front: string
    back: string
    tags?: string
    /** Other card types of the card (shared/cardTypes.ts); invalid ones are left out. */
    variants?: unknown[]
    /** Taken over only by a card that was not studied here; an invalid one is left out. */
    progress?: PluginProgress
  }[]
  /** Files for the media folder; cards refer to them as `<img src="name">`. */
  images?: { name: string; base64: string }[]
}

/** A plug-in's export: the file's content. */
export interface PluginExport {
  /** UTF-8 text, or base64 when `base64` is set. */
  content: string
  base64?: boolean
}

/** What installing or updating a plug-in came to. */
export interface InstallResult {
  id: string
  name: string
  version: string
  /** It replaced an installed version. */
  updated: boolean
  previousVersion: string | null
  /** It passed the checks and is on. When not: it is off (a new plug-in) or the old version is back (an update). */
  ok: boolean
  error?: string
}

/** A plug-in unpacked for the user to look at before it is installed; nothing of it has run. */
export interface InstallPreview {
  /** Names the unpacked folder when it is installed or discarded. */
  token: string
  id: string
  name: string
  version: string
  author: string
  description: string
  api: number
  permissions: Permission[]
  extends: ExtensionPoint[]
  hasBackend: boolean
  hasUi: boolean
  /** The installed version this would replace; null for a new plug-in. */
  installed: { version: string; permissions: Permission[] } | null
  /** Declared now but not by the installed version; all of them for a new plug-in. */
  newPermissions: Permission[]
}
