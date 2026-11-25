import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { ExternalChange } from '../shared/api'
import { contentTree, findFolderNode } from '../shared/folders'
import { isWithin, movedPath } from '../shared/notes'
import {
  DEFAULT_SPACE_DEFAULTS,
  SPACE_COLORS,
  SPACE_PATTERNS,
  generateSpace,
  moveModule,
  newGroup,
  newId,
  newModule,
  readSpaceDefaults,
  readSpaces,
  relocateSpaces,
  unsorted,
  type Space,
  type SpaceGroup,
  type SpaceModule,
  type SpaceModuleKind
} from '../shared/spaces'
import type { Notes } from './notes'
import type { Service } from './service'

// MCP tools for spaces (a folder turned into a page of groups and modules) and for the folders and notes in them, so
// an assistant can build and tidy a space as the user can in the app.

/** The notes folder as it is now, and a way to move something to the Trash (not available to the tests). */
export interface NotesAccess {
  notes: () => Notes
  trash: (absolutePath: string) => boolean
}

const SPACES = 'spaces'
const FAVORITES = 'favoriteSpaces'
const DEFAULTS = 'spaceDefaults'

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(typeof value === 'object' && value !== null && { structuredContent: (Array.isArray(value) ? { items: value } : value) as Record<string, unknown> })
})

const moduleKind = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('deck'), deck_id: z.number().int().describe('From list_decks') }),
  z.object({ kind: z.literal('folder'), path: z.string().describe('A folder of the notes folder, e.g. "Semester 1/Math"') }),
  z.object({ kind: z.literal('note'), path: z.string().describe('A note, e.g. "Semester 1/Intro"') }),
  z.object({ kind: z.literal('file'), path: z.string().describe('A file in the folder that is not a note') }),
  z.object({ kind: z.literal('text'), html: z.string().describe('A text block: simple HTML such as <p>, <b>, <ul>') }),
  z.object({
    kind: z.literal('image'),
    image: z.string().nullable().optional().describe('A file name from add_image'),
    size: z.enum(['small', 'medium', 'large']).optional()
  }),
  z.object({
    kind: z.literal('todo'),
    title: z.string().optional(),
    items: z.array(z.object({ text: z.string(), done: z.boolean().optional() })).optional()
  }),
  z.object({ kind: z.literal('stats') }).describe('The numbers of the folder'),
  z.object({ kind: z.literal('tiles') }).describe('The four number tiles of the statistics, on their own'),
  z.object({ kind: z.literal('counts') }).describe('Today\'s new, learning and due cards, on their own'),
  z.object({ kind: z.literal('progress') }).describe('The progress bar, on its own'),
  z.object({ kind: z.literal('study') }).describe('A button that studies the decks of its group'),
  z.object({ kind: z.literal('forget') }).describe('A button that makes the cards of the decks of its group new again, after asking the user'),
  z.object({ kind: z.literal('heatmap') }).describe('The activity of the last weeks'),
  z.object({ kind: z.literal('plugin'), plugin_id: z.string(), block_id: z.string() })
])
type ModuleInput = z.infer<typeof moduleKind>

export function registerSpaceTools(
  server: Pick<McpServer, 'registerTool'>,
  service: Service,
  access: NotesAccess,
  changed: (change: ExternalChange) => void,
  { readFiles = true }: { readFiles?: boolean } = {}
): void {
  const spaces = (): Record<string, Space> => readSpaces(service.settings()[SPACES])
  const saveSpaces = (next: Record<string, Space>): void => service.setSetting(SPACES, next)
  const favorites = (): string[] => {
    const stored = service.settings()[FAVORITES]
    return Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : []
  }
  const spaceAt = (path: string): Space => {
    const space = spaces()[path]
    if (!space) throw new Error(`There is no space at "${path}"; list_spaces shows them, create_space makes one`)
    return space
  }
  const edit = (path: string, summary: string, change: (space: Space) => Space): unknown => {
    const next = change(spaceAt(path))
    saveSpaces({ ...spaces(), [path]: next })
    changed({ summary })
    return describeSpace(path, next)
  }
  const tree = () => contentTree(service.decks(), access.notes().tree())
  const folderExists = (path: string): boolean => path !== '' && findFolderNode(tree(), path) !== undefined
  const onDisk = (path: string): boolean => existsSync(access.notes().absolute(path))

  const nameOf = (m: SpaceModule): string => {
    if (m.kind === 'deck') return service.decks().find((d) => d.id === m.deckId)?.path ?? `deck ${m.deckId}`
    if ('path' in m) return m.path
    if (m.kind === 'todo') return m.title
    return m.kind
  }
  const describeModule = (m: SpaceModule) => ({
    id: m.id,
    kind: m.kind,
    name: nameOf(m),
    width: m.w,
    collapsed: m.collapsed,
    ...(m.kind === 'deck' && { deck_id: m.deckId }),
    ...('path' in m && { path: m.path }),
    ...(m.kind === 'text' && { html: m.html }),
    ...(m.kind === 'image' && { image: m.image, size: m.size }),
    ...(m.kind === 'todo' && { title: m.title, items: m.items.map((i) => ({ id: i.id, text: i.text, done: i.done })) }),
    ...(m.kind === 'plugin' && { plugin_id: m.pluginId, block_id: m.blockId })
  })
  const describeSpace = (path: string, space: Space) => ({
    path,
    color: space.color,
    pattern: space.pattern,
    favorite: favorites().includes(path),
    groups: space.groups.map((g) => ({ id: g.id, title: g.title, collapsed: g.collapsed, modules: g.modules.map(describeModule) }))
  })

  const toKind = (input: ModuleInput): SpaceModuleKind => {
    switch (input.kind) {
      case 'deck':
        if (!service.decks().some((d) => d.id === input.deck_id)) throw new Error(`There is no deck ${input.deck_id}`)
        return { kind: 'deck', deckId: input.deck_id }
      case 'folder':
        if (!folderExists(input.path)) throw new Error(`There is no folder "${input.path}"`)
        return { kind: 'folder', path: input.path }
      case 'note':
      case 'file':
        if (!onDisk(input.path) || !statSync(access.notes().absolute(input.path)).isFile()) throw new Error(`There is no ${input.kind} "${input.path}"`)
        return { kind: input.kind, path: input.path }
      case 'text':
        return { kind: 'text', html: input.html }
      case 'image':
        return { kind: 'image', image: input.image ?? null, size: input.size ?? 'medium' }
      case 'todo':
        return {
          kind: 'todo',
          title: input.title ?? '',
          items: (input.items ?? []).map((i) => ({ id: newId(), text: i.text, done: i.done === true }))
        }
      case 'plugin':
        return { kind: 'plugin', pluginId: input.plugin_id, blockId: input.block_id }
      default:
        return { kind: input.kind }
    }
  }

  const path = z.string().min(1).describe('The space: the path of its folder, from list_spaces')
  const group = z.string().describe('A group id, from get_space')
  const color = z.enum(SPACE_COLORS).describe('The color that fills the space')
  const pattern = z.enum(SPACE_PATTERNS).describe('The pattern over the color')
  const read = { annotations: { readOnlyHint: true } }

  server.registerTool(
    'list_spaces',
    { description: 'The spaces (folders made into pages) with their color, pattern, favorite mark and how many groups and modules they hold.', annotations: read.annotations },
    () =>
      text(
        Object.entries(spaces()).map(([p, s]) => ({
          path: p,
          color: s.color,
          pattern: s.pattern,
          favorite: favorites().includes(p),
          groups: s.groups.length,
          modules: s.groups.reduce((n, g) => n + g.modules.length, 0)
        }))
      )
  )

  server.registerTool(
    'get_space',
    { description: 'A space in full: color, pattern and its groups with every module (decks, folders, notes, files, texts, images, to-do lists, statistics, plug-in blocks) and its id.', inputSchema: { path }, annotations: read.annotations },
    ({ path: p }) => {
      const space = spaceAt(p)
      const children = findFolderNode(tree(), p)?.children ?? []
      const files = onDisk(p) ? access.notes().files(p).map((f) => f.path) : []
      return text({ ...describeSpace(p, space), not_shown_yet: unsorted(space, children, files) })
    }
  )

  server.registerTool(
    'create_space',
    {
      description:
        'Make a folder a space: a first page with the folder\'s statistics and a group each for its decks, folders and notes. Pass groups: [] for an empty one. Color and pattern default to the user\'s settings.',
      inputSchema: { path, color: color.optional(), pattern: pattern.optional(), favorite: z.boolean().optional(), empty: z.boolean().optional() }
    },
    ({ path: p, color: c, pattern: pt, favorite, empty }) => {
      if (!folderExists(p)) throw new Error(`There is no folder "${p}"; create_folder makes one`)
      if (spaces()[p]) throw new Error(`"${p}" is a space already`)
      const defaults = readSpaceDefaults(service.settings()[DEFAULTS])
      const made = empty ? { color: defaults.color, pattern: defaults.pattern, groups: [] } : generateSpace(findFolderNode(tree(), p)?.children ?? [], defaults)
      const space: Space = { ...made, color: c ?? made.color, pattern: pt ?? made.pattern }
      saveSpaces({ ...spaces(), [p]: space })
      if (favorite) service.setSetting(FAVORITES, [...favorites().filter((f) => f !== p), p])
      changed({ summary: `Made "${p}" a space` })
      return text(describeSpace(p, space))
    }
  )

  server.registerTool(
    'update_space',
    {
      description: "Change a space's color, pattern or favorite mark; only what you give changes.",
      inputSchema: { path, color: color.optional(), pattern: pattern.optional(), favorite: z.boolean().optional() },
      annotations: { idempotentHint: true }
    },
    ({ path: p, color: c, pattern: pt, favorite }) => {
      if (favorite !== undefined) {
        spaceAt(p)
        service.setSetting(FAVORITES, favorite ? [...favorites().filter((f) => f !== p), p] : favorites().filter((f) => f !== p))
      }
      return text(edit(p, `Changed the space "${p}"`, (s) => ({ ...s, color: c ?? s.color, pattern: pt ?? s.pattern })))
    }
  )

  server.registerTool(
    'delete_space',
    { description: 'Turn a space back into a plain folder. The folder and everything in it stay; only the page is gone.', inputSchema: { path } },
    ({ path: p }) => {
      spaceAt(p)
      const { [p]: _gone, ...rest } = spaces()
      saveSpaces(rest)
      service.setSetting(FAVORITES, favorites().filter((f) => f !== p))
      changed({ summary: `"${p}" is a folder again` })
      return text({ path: p, deleted: true })
    }
  )

  server.registerTool(
    'add_space_group',
    {
      description: 'Add a group (a heading that folds, with modules below) to a space, at the end or before another group.',
      inputSchema: { path, title: z.string(), before_group_id: group.optional() }
    },
    ({ path: p, title, before_group_id }) =>
      text(
        edit(p, `Added the group "${title}" to "${p}"`, (s) => {
          const made = newGroup(title)
          const at = before_group_id ? s.groups.findIndex((g) => g.id === before_group_id) : -1
          if (before_group_id && at < 0) throw new Error(`There is no group ${before_group_id}`)
          return { ...s, groups: at < 0 ? [...s.groups, made] : [...s.groups.slice(0, at), made, ...s.groups.slice(at)] }
        })
      )
  )

  server.registerTool(
    'update_space_group',
    {
      description: "Rename a group, fold or unfold it, or move it before another group (or to the end with before_group_id: null).",
      inputSchema: { path, group_id: group, title: z.string().optional(), collapsed: z.boolean().optional(), before_group_id: group.nullable().optional() },
      annotations: { idempotentHint: true }
    },
    ({ path: p, group_id, title, collapsed, before_group_id }) =>
      text(
        edit(p, `Changed a group of "${p}"`, (s) => {
          const found = s.groups.find((g) => g.id === group_id)
          if (!found) throw new Error(`There is no group ${group_id}`)
          const changedGroup: SpaceGroup = { ...found, title: title ?? found.title, collapsed: collapsed ?? found.collapsed }
          const others = s.groups.filter((g) => g.id !== group_id)
          if (before_group_id === undefined) return { ...s, groups: s.groups.map((g) => (g.id === group_id ? changedGroup : g)) }
          const at = before_group_id === null ? others.length : others.findIndex((g) => g.id === before_group_id)
          if (at < 0) throw new Error(`There is no group ${before_group_id}`)
          return { ...s, groups: [...others.slice(0, at), changedGroup, ...others.slice(at)] }
        })
      )
  )

  server.registerTool(
    'delete_space_group',
    {
      description: 'Remove a group and its modules from the space. What the modules show (decks, notes, files) stays where it is.',
      inputSchema: { path, group_id: group }
    },
    ({ path: p, group_id }) =>
      text(
        edit(p, `Removed a group from "${p}"`, (s) => {
          if (!s.groups.some((g) => g.id === group_id)) throw new Error(`There is no group ${group_id}`)
          return { ...s, groups: s.groups.filter((g) => g.id !== group_id) }
        })
      )
  )

  server.registerTool(
    'add_space_module',
    {
      description:
        'Put a module in a space: a deck, folder, note or file of it, a text, an image (add_image first), a to-do list, the statistics, the activity or a plug-in block. Into a group by id, or into a new group with group_title; at the end, or before another module.',
      inputSchema: {
        path,
        module: moduleKind,
        group_id: group.optional().describe('Leave out, with no group_title, for the first group'),
        group_title: z.string().optional().describe('Makes a new group of this title and puts the module in it'),
        before_module_id: z.string().optional(),
        width: z.number().int().min(1).max(4).optional().describe('How many of the 4 columns it spans')
      }
    },
    ({ path: p, module, group_id, group_title, before_module_id, width }) =>
      text(
        edit(p, `Added a module to "${p}"`, (s) => {
          const made: SpaceModule = { ...newModule(toKind(module)), ...(width && { w: width }) }
          let groups = s.groups
          let into = group_id ?? groups[0]?.id
          if (group_title !== undefined || !into) {
            const fresh = newGroup(group_title ?? 'Modules')
            groups = [...groups, fresh]
            into = fresh.id
          }
          if (!groups.some((g) => g.id === into)) throw new Error(`There is no group ${into}`)
          return {
            ...s,
            groups: groups.map((g) => {
              if (g.id !== into) return g
              const at = before_module_id ? g.modules.findIndex((m) => m.id === before_module_id) : -1
              return { ...g, modules: at < 0 ? [...g.modules, made] : [...g.modules.slice(0, at), made, ...g.modules.slice(at)] }
            })
          }
        })
      )
  )

  server.registerTool(
    'update_space_module',
    {
      description:
        "Change a module: its width, fold, content (text html, a to-do list's title and items, an image and its size) or place (a group, before another module). Items replace the list; give id to keep an item.",
      inputSchema: {
        path,
        module_id: z.string(),
        width: z.number().int().min(1).max(4).optional(),
        collapsed: z.boolean().optional(),
        html: z.string().optional().describe('For a text module'),
        title: z.string().optional().describe('For a to-do list'),
        items: z.array(z.object({ id: z.string().optional(), text: z.string(), done: z.boolean().optional() })).optional().describe('For a to-do list'),
        image: z.string().nullable().optional().describe('For an image: a file name from add_image'),
        size: z.enum(['small', 'medium', 'large']).optional().describe('For an image'),
        group_id: group.optional().describe('Move it to this group'),
        before_module_id: z.string().optional().describe('Move it before this module, in that group')
      },
      annotations: { idempotentHint: true }
    },
    ({ path: p, module_id, width, collapsed, html, title, items, image, size, group_id, before_module_id }) =>
      text(
        edit(p, `Changed a module of "${p}"`, (s) => {
          const found = s.groups.flatMap((g) => g.modules).find((m) => m.id === module_id)
          if (!found) throw new Error(`There is no module ${module_id}`)
          const base = { w: width ?? found.w, collapsed: collapsed ?? found.collapsed }
          const next: SpaceModule =
            found.kind === 'text' ? { ...found, ...base, html: html ?? found.html }
            : found.kind === 'image' ? { ...found, ...base, image: image === undefined ? found.image : image, size: size ?? found.size }
            : found.kind === 'todo'
              ? {
                  ...found,
                  ...base,
                  title: title ?? found.title,
                  items: items ? items.map((i) => ({ id: i.id ?? newId(), text: i.text, done: i.done === true })) : found.items
                }
              : { ...found, ...base }
          const replaced: Space = { ...s, groups: s.groups.map((g) => ({ ...g, modules: g.modules.map((m) => (m.id === module_id ? next : m)) })) }
          const target = group_id ?? s.groups.find((g) => g.modules.some((m) => m.id === module_id))?.id
          if (!target || !replaced.groups.some((g) => g.id === target)) throw new Error(`There is no group ${group_id}`)
          return group_id || before_module_id ? moveModule(replaced, module_id, { group: target, before: before_module_id }) : replaced
        })
      )
  )

  server.registerTool(
    'remove_space_module',
    {
      description: 'Take a module off a space. What it shows (a deck, note, file) stays; use the delete tools to remove that.',
      inputSchema: { path, module_id: z.string() }
    },
    ({ path: p, module_id }) =>
      text(
        edit(p, `Removed a module from "${p}"`, (s) => {
          if (!s.groups.some((g) => g.modules.some((m) => m.id === module_id))) throw new Error(`There is no module ${module_id}`)
          return { ...s, groups: s.groups.map((g) => ({ ...g, modules: g.modules.filter((m) => m.id !== module_id) })) }
        })
      )
  )

  server.registerTool(
    'show_unsorted_in_space',
    {
      description: 'Add a module for everything in the space\'s folder that no module shows yet (see not_shown_yet in get_space), in a group "New".',
      inputSchema: { path }
    },
    ({ path: p }) =>
      text(
        edit(p, `Added what was missing to "${p}"`, (s) => {
          const missing = unsorted(s, findFolderNode(tree(), p)?.children ?? [], onDisk(p) ? access.notes().files(p).map((f) => f.path) : [])
          return missing.length ? { ...s, groups: [...s.groups, newGroup('New', missing.map(newModule))] } : s
        })
      )
  )

  // the folders and notes the spaces are made of
  const relocate = (from: string, to: string | null): void => {
    service.relocateDeckFolders(from, to)
    saveSpaces(relocateSpaces(spaces(), from, to))
    const moved = favorites().flatMap((f) => (!isWithin(f, from) ? [f] : to === null ? [] : [movedPath(f, from, to)]))
    service.setSetting(FAVORITES, moved)
  }
  const folderPath = z.string().describe('A folder of the notes folder; "" is its top level')
  const notePath = z.string().min(1).describe('The path of a note or folder, e.g. "Semester 1/Intro"')

  server.registerTool(
    'list_notes',
    {
      description: 'The folders, notes and decks filed in them as a tree, as the sidebar shows it; decks come first, then folders, then notes.',
      annotations: read.annotations
    },
    () => {
      type Node = ReturnType<typeof tree>[number]
      const plain = (n: Node): unknown =>
        n.kind === 'deck'
          ? { kind: 'deck', deck_id: n.deck.id, name: n.deck.name }
          : n.kind === 'folder'
            ? { kind: 'folder', path: n.entry.path, name: n.entry.name, space: spaces()[n.entry.path] !== undefined, children: n.children.map(plain) }
            : { kind: 'note', path: n.entry.path, name: n.entry.name }
      return text(tree().map(plain))
    }
  )

  server.registerTool(
    'list_files',
    {
      description: 'The files of a folder that are not notes (slides, PDFs, sheets, images) with their size, and whether its space shows each one.',
      inputSchema: { folder: z.string().min(1) },
      annotations: read.annotations
    },
    ({ folder }) => {
      if (!folderExists(folder)) throw new Error(`There is no folder "${folder}"`)
      const shown = new Set((spaces()[folder]?.groups ?? []).flatMap((g) => g.modules.flatMap((m) => (m.kind === 'file' ? [m.path] : []))))
      return text(access.notes().files(folder).map((f) => ({ path: f.path, name: f.name, bytes: f.bytes, in_space: shown.has(f.path) })))
    }
  )

  server.registerTool('read_note', { description: "A note's text (Markdown).", inputSchema: { path: notePath }, annotations: read.annotations }, ({ path: p }) =>
    text({ path: p, text: access.notes().read(p) })
  )

  server.registerTool(
    'write_note',
    { description: "Replace a note's text (Markdown). Read it first with read_note to keep what is there.", inputSchema: { path: notePath, text: z.string() }, annotations: { idempotentHint: true } },
    ({ path: p, text: body }) => {
      access.notes().write(p, body)
      changed({ summary: `Changed the note "${p}"` })
      return text({ path: p, written: true })
    }
  )

  server.registerTool(
    'create_note',
    { description: 'Create a note in a folder, with its text if you like. Returns its path.', inputSchema: { folder: folderPath, name: z.string().min(1), text: z.string().optional() } },
    ({ folder, name, text: body }) => {
      const made = access.notes().createNote(folder, name)
      if (body) access.notes().write(made, body)
      changed({ summary: `Created the note "${made}"` })
      return text({ path: made })
    }
  )

  server.registerTool(
    'create_folder',
    { description: 'Create a folder, inside another one or at the top level. Returns its path; make it a space with create_space.', inputSchema: { parent: folderPath, name: z.string().min(1) } },
    ({ parent, name }) => {
      const made = access.notes().createFolder(parent, name)
      changed({ summary: `Created the folder "${made}"` })
      return text({ path: made })
    }
  )

  server.registerTool(
    'create_items',
    {
      description:
        'Create many folders and notes in one call, with the folders above them as needed, and show them in a space: for example the 16 weekly notes of a course. Each item has a path below `base` (e.g. "Class notes/Week 1") and is a folder or a note (with its text). Items that exist are left as they are when skip_existing is set, else the call stops there. Give `space` (a space\'s path) to put what you made at the first level below `base` into the space as modules, in the group group_id, or in a new group called group_title.',
      inputSchema: {
        base: z.string().describe('The folder the paths start in; "" is the top level of the notes folder. Made if it is not there'),
        items: z
          .array(
            z.object({
              path: z.string().min(1).describe('Below base, with / between folders; a note\'s name has no .md'),
              kind: z.enum(['folder', 'note']).optional().describe('Default: a note'),
              text: z.string().optional().describe('The note\'s Markdown text')
            })
          )
          .min(1)
          .max(200),
        skip_existing: z.boolean().optional(),
        space: z.string().optional().describe('A space whose modules should show what was made'),
        group_id: z.string().optional(),
        group_title: z.string().optional().describe('A new group of this name for the modules')
      }
    },
    ({ base, items, skip_existing, space, group_id, group_title }) => {
      const notes = access.notes()
      const made: string[] = []
      const skipped: string[] = []
      const topLevel = new Set<string>()
      notes.ensureFolder(base)
      for (const item of items) {
        const parts = item.path.split('/').filter(Boolean)
        const name = parts.at(-1)
        if (!name) throw new Error(`Not a path: "${item.path}"`)
        const folder = notes.ensureFolder([base, ...parts.slice(0, -1)].filter(Boolean).join('/'))
        const wanted = `${folder ? `${folder}/` : ''}${name}${item.kind === 'folder' ? '' : '.md'}`
        if (onDisk(wanted)) {
          if (!skip_existing) throw new Error(`"${wanted}" exists already`)
          skipped.push(wanted)
        } else {
          const path = item.kind === 'folder' ? notes.createFolder(folder, name) : notes.createNote(folder, name)
          if (item.kind !== 'folder' && item.text) notes.write(path, item.text)
          made.push(path)
        }
        // what lies directly below base is what the space shows
        topLevel.add(parts.length === 1 ? wanted : `${[base, parts[0]].filter(Boolean).join('/')}`)
      }
      let shown = 0
      if (space) {
        edit(space, `Added ${made.length} items to "${space}"`, (s) => {
          const kinds = [...topLevel].flatMap((path): SpaceModuleKind[] => {
            if (s.groups.some((g) => g.modules.some((m) => 'path' in m && m.path === path))) return []
            const full = notes.absolute(path)
            return statSync(full).isDirectory() ? [{ kind: 'folder', path }] : [{ kind: 'note', path }]
          })
          shown = kinds.length
          if (!kinds.length) return s
          const modules = kinds.map(newModule)
          const into = group_id ? s.groups.find((g) => g.id === group_id) : undefined
          if (group_id && !into) throw new Error(`There is no group ${group_id}`)
          if (into) return { ...s, groups: s.groups.map((g) => (g.id === into.id ? { ...g, modules: [...g.modules, ...modules] } : g)) }
          return { ...s, groups: [...s.groups, newGroup(group_title ?? 'New', modules)] }
        })
      } else changed({ summary: `Created ${made.length} items in "${base || 'the notes folder'}"` })
      return text({ created: made, skipped, shown_in_space: shown })
    }
  )

  server.registerTool(
    'rename_item',
    { description: 'Rename a note or folder. Spaces, their modules and the links in notes follow.', inputSchema: { path: notePath, name: z.string().min(1) } },
    ({ path: p, name }) => {
      const to = access.notes().rename(p, name)
      relocate(p, to)
      changed({ summary: `Renamed "${p}" to "${to}"` })
      return text({ path: to })
    }
  )

  server.registerTool(
    'move_item',
    { description: 'Move a note or folder into another folder ("" for the top level). Spaces, their modules and the links in notes follow.', inputSchema: { path: notePath, folder: folderPath } },
    ({ path: p, folder }) => {
      const to = access.notes().move(p, folder)
      relocate(p, to)
      changed({ summary: `Moved "${p}" to "${to}"` })
      return text({ path: to })
    }
  )

  server.registerTool(
    'delete_item',
    {
      description: 'Move a note, file or folder with everything in it to the Trash. Its space and the modules showing it go too.',
      inputSchema: { path: notePath },
      annotations: { destructiveHint: true }
    },
    ({ path: p }) => {
      if (!access.trash(access.notes().absolute(p))) throw new Error('Could not move it to the Trash')
      relocate(p, null)
      changed({ summary: `Moved "${p}" to the Trash` })
      return text({ path: p, deleted: true })
    }
  )

  server.registerTool(
    'file_deck',
    { description: 'File a deck in a folder, or take it out of its folder with folder: null.', inputSchema: { deck_id: z.number().int(), folder: z.string().nullable() }, annotations: { idempotentHint: true } },
    ({ deck_id, folder }) => {
      service.moveDeckToFolder(deck_id, folder, access.notes().tree())
      changed({ summary: folder ? `Filed deck ${deck_id} in "${folder}"` : `Took deck ${deck_id} out of its folder` })
      return text({ deck_id, folder })
    }
  )

  server.registerTool(
    'get_space_defaults',
    { description: 'What every new space starts with: color, pattern, and whether it is playful (pop-in, cheering statistics).', annotations: read.annotations },
    () => text(readSpaceDefaults(service.settings()[DEFAULTS]))
  )

  server.registerTool(
    'update_space_defaults',
    {
      description: 'Change what new spaces start with; spaces that exist keep theirs. Only what you give changes.',
      inputSchema: { color: color.optional(), pattern: pattern.optional(), playful: z.boolean().optional() },
      annotations: { idempotentHint: true }
    },
    ({ color: c, pattern: pt, playful }) => {
      const now = readSpaceDefaults(service.settings()[DEFAULTS] ?? DEFAULT_SPACE_DEFAULTS)
      const next = { color: c ?? now.color, pattern: pt ?? now.pattern, playful: playful ?? now.playful }
      service.setSetting(DEFAULTS, next)
      changed({ summary: 'Changed what new spaces start with' })
      return text(next)
    }
  )

  // reads files of this computer, so the assistant of a plug-in does not get it, as with add_image
  if (readFiles)
    server.registerTool(
      'add_files_to_folder',
      {
        description:
          'Copy files from this computer (absolute paths) into a folder of the notes folder; a taken name gets a number. With space: true the folder\'s space also gets a module for each file.',
        inputSchema: { folder: z.string().min(1), sources: z.array(z.string()).min(1).max(50), space: z.boolean().optional() }
      },
      ({ folder, sources, space }) => {
        if (!folderExists(folder)) throw new Error(`There is no folder "${folder}"`)
        for (const source of sources) {
          if (!isAbsolute(source) || !existsSync(source) || !statSync(source).isFile()) throw new Error(`Not a file on this computer: ${source}`)
        }
        const paths = access.notes().addFiles(folder, sources)
        if (space && spaces()[folder])
          edit(folder, `Added ${paths.length} file${paths.length === 1 ? '' : 's'} to "${folder}"`, (s) => ({
            ...s,
            groups: [...s.groups, newGroup('Files', paths.map((path) => newModule({ kind: 'file', path })))]
          }))
        else changed({ summary: `Added ${paths.length} file${paths.length === 1 ? '' : 's'} to "${folder}"` })
        return text({ paths })
      }
    )
}
