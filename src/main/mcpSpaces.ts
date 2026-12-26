import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { DeckInfo, ExternalChange } from '../shared/api'
import { cappedCounts } from '../shared/folderLimits'
import { contentTree, decksBelow, findFolderNode } from '../shared/folders'
import { isWithin, movedPath, NOTE_EXTENSION } from '../shared/notes'
import { wellKnownShare } from '../shared/progress'
import { CALENDAR_SETTING, isLocalDate, leaveSpace, readCalendarEvents, relocateCalendar, toLocalDate, type CalendarEvent } from '../shared/calendar'
import { examToAdd, isOwnExam, ownExam, shownExam, type ExamModule, type ShownExam } from '../shared/exam'
import { readSpaceResume, relocateSpaceResume, SPACE_RESUME_SETTING } from '../shared/spaceResume'
import {
  DEFAULT_SPACE_DEFAULTS,
  SPACE_COLORS,
  decksOfGroup,
  SPACE_PATTERNS,
  generateSpace,
  lookOf,
  moveModule,
  newGroup,
  newId,
  newModule,
  readSpaceDefaults,
  readSpaces,
  relocateSpaces,
  unsorted,
  withLook,
  type Space,
  type SpaceColor,
  type SpaceGroup,
  type SpaceLook,
  type SpaceModule,
  type SpaceModuleKind,
  type SpacePattern
} from '../shared/spaces'
import { webAddress } from '../shared/links'
import { privateFolderOf, readSharedSpaces, SHARED_SPACES_SETTING, sharedWith } from '../shared/sharedSpaces'
import { rememberShown, withoutAutomatic } from '../shared/spaceSeen'
import { keepExamLinks } from './examLinks'
import { planNewItems } from './newItems'
import { undoOnly } from './mcpUndo'
import type { Notes } from './notes'
import type { Service } from './service'

// MCP tools for spaces (a folder turned into a page of groups and modules) and for the folders and notes in them, so
// an assistant can build and tidy a space as the user can in the app.

/** The notes folder as it is now, and a way to move something to the Trash (not available to the tests). */
export interface NotesAccess {
  notes: () => Notes
  trash: (absolutePath: string) => boolean
  /** The blocks the plug-ins that are on offer for a space, as the window last told. */
  pluginBlocks?: () => { pluginId: string; id: string; title: string }[]
  /** What the window shows now: a deck, a folder or space (by path), a note, or another page. */
  currentView?: () => { kind: string; deckId?: number | null; path?: string; doing?: string } | null
}

const SPACES = 'spaces'
const FAVORITES = 'favoriteSpaces'

const changedLook = (now: SpaceLook, color?: SpaceColor, pattern?: SpacePattern): SpaceLook =>
  color === undefined && pattern === undefined ? lookOf(now) : { color: color ?? now.color, pattern: pattern ?? now.pattern }
const DEFAULTS = 'spaceDefaults'

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(typeof value === 'object' && value !== null && { structuredContent: (Array.isArray(value) ? { items: value } : value) as Record<string, unknown> })
})

const examDate = z.string().refine(isLocalDate, 'Must be a real day as YYYY-MM-DD')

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
  z.object({
    kind: z.literal('link'),
    url: z.string().describe('A web address: a video (YouTube, Vimeo), an article or any page'),
    title: z.string().optional(),
    embed: z.boolean().optional().describe('Show the page or video inside the space (default) instead of as a link')
  }),
  z.object({ kind: z.literal('stats') }).describe('The numbers of the folder'),
  z.object({ kind: z.literal('tiles') }).describe('The four number tiles of the statistics, on their own'),
  z.object({ kind: z.literal('counts') }).describe('The new cards, learning cards and reviews left today, on their own'),
  z.object({ kind: z.literal('progress') }).describe('The progress bar, on its own'),
  z.object({ kind: z.literal('study') }).describe('A button that studies the decks of its group'),
  z.object({ kind: z.literal('forget') }).describe('A button that makes the cards of the decks of its group new again, after asking the user'),
  z.object({ kind: z.literal('heatmap') }).describe('The activity of the last weeks'),
  z.object({ kind: z.literal('bookmarks') }).describe('The bookmarked cards of the decks of the space, to go through and edit'),
  z.object({ kind: z.literal('calendar') }).describe("The space's part of the calendar (its lectures, exams, deadlines, study blocks); its events are set with the calendar tools"),
  z
    .object({
      kind: z.literal('exam'),
      title: z.string().optional().describe('The name of the exam'),
      date: examDate.nullable().optional().describe('The day of the exam, YYYY-MM-DD; without one the widget asks the user for it')
    })
    .describe('A countdown to an exam: the days left and how many new cards a day it takes to start every card of the space before it. It shows an exam of the calendar: with a date it adds that exam there, without one it shows the next exam of the space'),
  z.object({ kind: z.literal('plugin'), plugin_id: z.string(), block_id: z.string() })
])
type ModuleInput = z.infer<typeof moduleKind>

export function registerSpaceTools(
  server: Pick<McpServer, 'registerTool'>,
  service: Service,
  access: NotesAccess,
  changed: (change: ExternalChange) => void,
  { readFiles = true, hasImage = () => true }: { readFiles?: boolean; hasImage?: (name: string) => boolean } = {}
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
  /** What a change of spaces puts back when it is undone: the spaces and the favorites as they are now. */
  const undoPoint = (): number => service.rememberSettings([SPACES, FAVORITES, CALENDAR_SETTING])
  const edit = (path: string, summary: string, change: (space: Space) => Space, undoToken = undoPoint()): ReturnType<typeof describeSpace> & { undo_token: number } => {
    const before = spaceAt(path)
    const next = rememberShown(change(before), before)
    saveSpaces({ ...spaces(), [path]: next })
    changed({ summary, undoToken })
    return { ...describeSpace(path, next), undo_token: undoToken }
  }
  const tree = () => contentTree(service.decks(), access.notes().treeWithoutImageFolders(service.foldersInUse()))
  const folderExists = (path: string): boolean => path !== '' && findFolderNode(tree(), path) !== undefined
  const onDisk = (path: string): boolean => existsSync(access.notes().absolute(path))
  /** A note, file or folder that exists, also when a note's path is given without ".md". */
  const existing = (path: string): string => {
    if (onDisk(path)) return path
    if (onDisk(`${path}.md`)) return `${path}.md`
    throw new Error(`There is no note, file or folder "${path}"; list_notes shows them`)
  }

  const noteAt = (path: string): string => {
    const note = path.toLowerCase().endsWith(NOTE_EXTENSION) ? path : `${path}${NOTE_EXTENSION}`
    if (onDisk(note) && statSync(access.notes().absolute(note)).isFile()) return note
    if (onDisk(path)) throw new Error(`"${path}" is not a note`)
    throw new Error(`There is no note, file or folder "${path}"; list_notes shows them`)
  }

  const calendar = (): CalendarEvent[] => readCalendarEvents(service.settings()[CALENDAR_SETTING])
  const examOf = (path: string, m: ExamModule) => shownExam(m, path, calendar(), toLocalDate(new Date()))
  const saveExam = (event: CalendarEvent): void => {
    const events = calendar()
    service.setSetting(CALENDAR_SETTING, events.some((e) => e.id === event.id) ? events.map((e) => (e.id === event.id ? event : e)) : [...events, event])
  }
  const withoutExam = (path: string, m: ExamModule, shown: ShownExam | null): ExamModule => {
    const { eventId, ...unlinked } = { ...m, date: null }
    if (shown?.inCalendar && isOwnExam(shown.event, m, path)) {
      service.setSetting(CALENDAR_SETTING, calendar().filter((e) => e.id !== shown.event.id))
      return unlinked
    }
    if (shown?.inCalendar && eventId === shown.event.id && examOf(path, unlinked)?.event.id === eventId)
      throw new Error(`The countdown shows the exam "${shown.event.title}" of the calendar, and would go on showing it as the next exam of the space; delete_calendar_event with the id ${eventId} removes that exam`)
    return unlinked
  }
  const changeExam = (path: string, m: ExamModule, title: string | undefined, date: string | null | undefined): ExamModule => {
    if (title === undefined && date === undefined) return m
    const named = { ...m, title: title ?? m.title }
    const shown = examOf(path, m)
    if (date === null) return withoutExam(path, named, shown)
    const day = date ?? shown?.event.date
    if (day === undefined) return named
    const event = shown?.inCalendar ? shown.event : examToAdd(m, day, path, calendar())
    saveExam({ ...event, title: title ?? event.title, date: day })
    return shown?.inCalendar && date === undefined ? named : { ...named, eventId: event.id, date: null }
  }

  const sharedSpaceAt = (path: string) => sharedWith(readSharedSpaces(service.settings()[SHARED_SPACES_SETTING]), path)
  const isHiddenGroup = (path: string, g: SpaceGroup): boolean => g.private === true && sharedSpaceAt(path) !== null
  const topDeck = (id: number): DeckInfo | undefined => {
    const decks = service.decks()
    let deck = decks.find((d) => d.id === id)
    while (deck && deck.parentId !== null) {
      const parent = deck.parentId
      deck = decks.find((d) => d.id === parent)
    }
    return deck
  }
  const keepHiddenGroupPrivate = (path: string, g: SpaceGroup | undefined, contents: readonly SpaceModuleKind[]): void => {
    if (!g || !isHiddenGroup(path, g)) return
    for (const content of contents) {
      const deck = content.kind === 'deck' ? topDeck(content.deckId) : undefined
      const place = deck ? deck.folderPath : 'path' in content ? content.path : null
      const shared = place ? sharedSpaceAt(place) : null
      if (!shared) continue
      const name = deck ? `The deck "${deck.name}"` : `"${place}"`
      const tool = deck ? `file_deck with the deck ${deck.id}` : 'move_item'
      throw new Error(`${name} is shared with everyone in the space "${shared.path}", but the group "${g.title}" is only for the user. Put it into the folder "${privateFolderOf(shared.path)}" first (${tool}), which takes it away from the others, or choose another group`)
    }
  }

  const nameOf = (m: SpaceModule, path: string): string => {
    if (m.kind === 'deck') return service.decks().find((d) => d.id === m.deckId)?.path ?? `deck ${m.deckId}`
    if ('path' in m) return m.path
    if (m.kind === 'todo') return m.title
    if (m.kind === 'link') return m.title || m.url
    if (m.kind === 'exam') return examOf(path, m)?.event.title || m.title || m.kind
    return m.kind
  }
  const describeModule = (m: SpaceModule, path: string) => ({
    id: m.id,
    kind: m.kind,
    name: nameOf(m, path),
    width: m.w,
    collapsed: m.collapsed,
    ...(m.private && { only_for_me: true }),
    ...(m.kind === 'deck' && { deck_id: m.deckId }),
    ...('path' in m && { path: m.path }),
    ...(m.kind === 'text' && { html: m.html }),
    ...(m.kind === 'image' && { image: m.image, size: m.size }),
    ...(m.kind === 'link' && { url: m.url, title: m.title, embed: m.embed }),
    ...(m.kind === 'todo' && { title: m.title, items: m.items.map((i) => ({ id: i.id, text: i.text, done: i.done })) }),
    ...(m.kind === 'exam' && { title: examOf(path, m)?.event.title || m.title, date: examOf(path, m)?.event.date ?? null }),
    ...(m.kind === 'plugin' && { plugin_id: m.pluginId, block_id: m.blockId })
  })
  const describeSpace = (path: string, space: Space) => ({
    path,
    color: space.color,
    pattern: space.pattern,
    background: space.background ?? null,
    icon: space.icon ?? null,
    favorite: favorites().includes(path),
    groups: space.groups.map((g) => ({ id: g.id, title: g.title, collapsed: g.collapsed, ...(g.private && { only_for_me: true }), modules: g.modules.map((m) => describeModule(m, path)) }))
  })

  const linkUrl = (input: string): string => {
    const address = webAddress(input)
    if (!address) throw new Error(`"${input}" is not a web address (http or https)`)
    return address.href
  }

  const knownImage = (name: string | null): string | null => {
    if (name !== null && !hasImage(name)) throw new Error(`There is no image "${name}"; add_image stores one`)
    return name
  }

  const toKind = (input: ModuleInput): SpaceModuleKind => {
    switch (input.kind) {
      case 'deck':
        if (!service.decks().some((d) => d.id === input.deck_id)) throw new Error(`There is no deck ${input.deck_id}`)
        return { kind: 'deck', deckId: input.deck_id }
      case 'folder':
        if (!folderExists(input.path)) throw new Error(`There is no folder "${input.path}"`)
        return { kind: 'folder', path: input.path }
      case 'note':
      case 'file': {
        const path = input.kind === 'note' ? existing(input.path) : input.path
        if (!onDisk(path) || !statSync(access.notes().absolute(path)).isFile()) throw new Error(`There is no ${input.kind} "${input.path}"`)
        return { kind: input.kind, path }
      }
      case 'text':
        return { kind: 'text', html: input.html }
      case 'image':
        return { kind: 'image', image: knownImage(input.image ?? null), size: input.size ?? 'medium' }
      case 'link':
        return { kind: 'link', url: linkUrl(input.url), title: input.title ?? '', embed: input.embed !== false }
      case 'todo':
        return {
          kind: 'todo',
          title: input.title ?? '',
          items: (input.items ?? []).map((i) => ({ id: newId(), text: i.text, done: i.done === true }))
        }
      case 'exam':
        return { kind: 'exam', title: input.title ?? '', date: input.date ?? null }
      case 'plugin':
        if (!(access.pluginBlocks?.() ?? []).some((b) => b.pluginId === input.plugin_id && b.id === input.block_id))
          throw new Error(`No plug-in that is on offers the widget "${input.block_id}" of "${input.plugin_id}"; list_plugin_blocks shows them`)
        return { kind: 'plugin', pluginId: input.plugin_id, blockId: input.block_id }
      default:
        return { kind: input.kind }
    }
  }

  const path = z.string().min(1).describe('The space: the path of its folder, from list_spaces')
  const group = z.string().describe('A group id, from get_space')
  const color = z.enum(SPACE_COLORS).describe('The color that fills the space')
  const pattern = z.enum(SPACE_PATTERNS).describe('The pattern over the color')
  const icon = z.string().regex(/^[A-Z][A-Za-z0-9]*$/).describe('The name of a Lucide icon in PascalCase, e.g. "FlaskConical" or "Languages"')
  const read = { annotations: { readOnlyHint: true } }

  server.registerTool(
    'list_spaces',
    { description: 'The spaces (folders made into pages) with their color, pattern, background from a plug-in (it covers color and pattern; null for none), favorite mark and how many groups and modules they hold.', annotations: read.annotations },
    () =>
      text(
        Object.entries(spaces()).map(([p, s]) => ({
          path: p,
          color: s.color,
          pattern: s.pattern,
          background: s.background ?? null,
          icon: s.icon ?? null,
          favorite: favorites().includes(p),
          groups: s.groups.length,
          modules: s.groups.reduce((n, g) => n + g.modules.length, 0)
        }))
      )
  )

  server.registerTool(
    'get_space',
    { description: 'A space in full: color, pattern, background from a plug-in (it covers color and pattern; null for none) and its groups with every module (decks, folders, notes, files, texts, images, to-do lists, statistics, plug-in blocks) and its id.', inputSchema: { path }, annotations: read.annotations },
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
        'Make a folder a space: a first page with the folder\'s statistics and a group each for its decks, folders and notes. Pass groups: [] for an empty one. Color and pattern default to the user\'s settings; giving either leaves out a plug-in background set there.',
      inputSchema: { path, color: color.optional(), pattern: pattern.optional(), icon: icon.optional(), favorite: z.boolean().optional(), empty: z.boolean().optional() }
    },
    ({ path: p, color: c, pattern: pt, icon: ic, favorite, empty }) => {
      if (!folderExists(p)) throw new Error(`There is no folder "${p}"; create_folder makes one`)
      if (spaces()[p]) throw new Error(`"${p}" is a space already`)
      const defaults = readSpaceDefaults(service.settings()[DEFAULTS])
      const made = empty ? { ...lookOf(defaults), groups: [] } : generateSpace(findFolderNode(tree(), p)?.children ?? [], defaults)
      const space: Space = { ...withLook(made, changedLook(made, c, pt)), ...(ic && { icon: ic }) }
      const undoToken = undoPoint()
      saveSpaces({ ...spaces(), [p]: space })
      if (favorite) service.setSetting(FAVORITES, [...favorites().filter((f) => f !== p), p])
      changed({ summary: `Made "${p}" a space`, undoToken })
      return text({ ...describeSpace(p, space), undo_token: undoToken })
    }
  )

  server.registerTool(
    'update_space',
    {
      description: "Change a space's color, pattern, icon or favorite mark; only what you give changes, but a color or pattern also removes a plug-in background, which would hide it. icon: null gives it the icon of every space again.",
      inputSchema: { path, color: color.optional(), pattern: pattern.optional(), icon: icon.nullable().optional(), favorite: z.boolean().optional() },
      annotations: { idempotentHint: true }
    },
    ({ path: p, color: c, pattern: pt, icon: ic, favorite }) => {
      const undoToken = undoPoint()
      if (favorite !== undefined) {
        spaceAt(p)
        service.setSetting(FAVORITES, favorite ? [...favorites().filter((f) => f !== p), p] : favorites().filter((f) => f !== p))
      }
      return text(
        edit(
          p,
          `Changed the space "${p}"`,
          (s) => {
            const { icon: _icon, ...rest } = s
            const nextIcon = ic === undefined ? s.icon : (ic ?? undefined)
            return { ...withLook(rest, changedLook(s, c, pt)), ...(nextIcon && { icon: nextIcon }) }
          },
          undoToken
        )
      )
    }
  )

  server.registerTool(
    'delete_space',
    { description: 'Turn a space back into a plain folder. The folder and everything in it stay; only the page is gone.', inputSchema: { path } },
    ({ path: p }) => {
      spaceAt(p)
      const undoToken = undoPoint()
      const { [p]: _gone, ...rest } = spaces()
      saveSpaces(rest)
      service.setSetting(FAVORITES, favorites().filter((f) => f !== p))
      service.setSetting(CALENDAR_SETTING, leaveSpace(readCalendarEvents(service.settings()[CALENDAR_SETTING]), p))
      changed({ summary: `"${p}" is a folder again`, undoToken })
      return text({ path: p, deleted: true, undo_token: undoToken })
    }
  )

  server.registerTool(
    'add_space_group',
    {
      description: 'Add a group (a heading that folds, with modules below) to a space, at the end or before another group. Returns the new group_id and the space.',
      inputSchema: { path, title: z.string(), before_group_id: group.optional() }
    },
    ({ path: p, title, before_group_id }) => {
      const made = newGroup(title)
      return text({
        group_id: made.id,
        ...edit(p, `Added the group "${title}" to "${p}"`, (s) => {
          const at = before_group_id ? s.groups.findIndex((g) => g.id === before_group_id) : -1
          if (before_group_id && at < 0) throw new Error(`There is no group ${before_group_id}`)
          return { ...s, groups: at < 0 ? [...s.groups, made] : [...s.groups.slice(0, at), made, ...s.groups.slice(at)] }
        })
      })
    }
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
        'Put a module in a space: a deck, folder, note or file of it, a text, an image (add_image first), a to-do list, the statistics, the activity, the bookmarked cards, a calendar, an exam countdown or a plug-in block. Into a group by id, or into a new group with group_title; at the end, or before another module. If the app sorted the same thing in by itself, that module goes. Returns the new module_id and the space.',
      inputSchema: {
        path,
        module: moduleKind,
        group_id: group.optional().describe('Leave out, with no group_title, for the first group that is not only for the user'),
        group_title: z.string().optional().describe('Makes a new group of this title and puts the module in it'),
        before_module_id: z.string().optional(),
        width: z.number().int().min(1).max(4).optional().describe('How many of the 4 columns it spans')
      }
    },
    ({ path: p, module, group_id, group_title, before_module_id, width }) => {
      const wanted: SpaceModule = { ...newModule(toKind(module)), ...(width && { w: width }) }
      const made: SpaceModule = wanted.kind === 'exam' ? { ...wanted, date: null } : wanted
      return text({
        module_id: made.id,
        ...edit(p, `Added a module to "${p}"`, (current) => {
          const s = withoutAutomatic(current, made, group_id)
          let groups = s.groups
          let into = group_id ?? groups.find((g) => !isHiddenGroup(p, g))?.id
          if (group_title !== undefined || !into) {
            const fresh = newGroup(group_title ?? 'Modules')
            groups = [...groups, fresh]
            into = fresh.id
          }
          if (!groups.some((g) => g.id === into)) throw new Error(`There is no group ${into}`)
          keepHiddenGroupPrivate(p, groups.find((g) => g.id === into), [made])
          if (wanted.kind === 'exam' && wanted.date) saveExam(ownExam(wanted, wanted.date, p))
          return {
            ...s,
            groups: groups.map((g) => {
              if (g.id !== into) return g
              const at = before_module_id ? g.modules.findIndex((m) => m.id === before_module_id) : -1
              return { ...g, modules: at < 0 ? [...g.modules, made] : [...g.modules.slice(0, at), made, ...g.modules.slice(at)] }
            })
          }
        })
      })
    }
  )

  server.registerTool(
    'update_space_module',
    {
      description:
        "Change a module: its width, fold, content (text html, a to-do list's title and items, an exam's title and date, an image and its size, a link's address, title and whether it shows in the space) or place (a group, before another module). Items replace the list; give id to keep an item.",
      inputSchema: {
        path,
        module_id: z.string(),
        width: z.number().int().min(1).max(4).optional(),
        collapsed: z.boolean().optional(),
        html: z.string().optional().describe('For a text module'),
        title: z.string().optional().describe('For a to-do list, a link or an exam countdown'),
        url: z.string().optional().describe('For a link: its web address'),
        embed: z.boolean().optional().describe('For a link: show the page or video inside the space instead of as a link'),
        date: examDate.nullable().optional().describe('For an exam countdown: YYYY-MM-DD, or null to take the exam it made out of the calendar; an exam that was made in the calendar stays there'),
        items: z.array(z.object({ id: z.string().optional(), text: z.string(), done: z.boolean().optional() })).optional().describe('For a to-do list'),
        image: z.string().nullable().optional().describe('For an image: a file name from add_image'),
        size: z.enum(['small', 'medium', 'large']).optional().describe('For an image'),
        group_id: group.optional().describe('Move it to this group'),
        before_module_id: z.string().optional().describe('Move it before this module, in that group')
      },
      annotations: { idempotentHint: true }
    },
    ({ path: p, module_id, width, collapsed, html, title, url, embed, date, items, image, size, group_id, before_module_id }) => {
      if (title !== undefined || date !== undefined) keepExamLinks(service)
      return text(
        edit(p, `Changed a module of "${p}"`, (s) => {
          const found = s.groups.flatMap((g) => g.modules).find((m) => m.id === module_id)
          if (!found) throw new Error(`There is no module ${module_id}`)
          if (group_id && !s.groups.some((g) => g.id === group_id)) throw new Error(`There is no group ${group_id}`)
          keepHiddenGroupPrivate(p, s.groups.find((g) => g.id === group_id), [found])
          const base = { w: width ?? found.w, collapsed: collapsed ?? found.collapsed }
          const next: SpaceModule =
            found.kind === 'text' ? { ...found, ...base, html: html ?? found.html }
            : found.kind === 'image' ? { ...found, ...base, image: image === undefined ? found.image : knownImage(image), size: size ?? found.size }
            : found.kind === 'link' ? { ...found, ...base, title: title ?? found.title, url: url === undefined ? found.url : linkUrl(url), embed: embed ?? found.embed }
            : found.kind === 'todo'
              ? {
                  ...found,
                  ...base,
                  title: title ?? found.title,
                  items: items ? items.map((i) => ({ id: i.id ?? newId(), text: i.text, done: i.done === true })) : found.items
                }
            : found.kind === 'exam' ? { ...changeExam(p, found, title, date), ...base }
              : { ...found, ...base }
          const replaced: Space = { ...s, groups: s.groups.map((g) => ({ ...g, modules: g.modules.map((m) => (m.id === module_id ? next : m)) })) }
          const target = group_id ?? s.groups.find((g) => g.modules.some((m) => m.id === module_id))?.id
          if (!target || !replaced.groups.some((g) => g.id === target)) throw new Error(`There is no group ${group_id}`)
          return group_id || before_module_id ? moveModule(replaced, module_id, { group: target, before: before_module_id }) : replaced
        })
      )
    }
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
    service.setSetting(CALENDAR_SETTING, relocateCalendar(readCalendarEvents(service.settings()[CALENDAR_SETTING]), from, to))
    const moved = favorites().flatMap((f) => (!isWithin(f, from) ? [f] : to === null ? [] : [movedPath(f, from, to)]))
    service.setSetting(FAVORITES, moved)
    service.setSetting(SPACE_RESUME_SETTING, relocateSpaceResume(readSpaceResume(service.settings()[SPACE_RESUME_SETTING]), from, to))
  }
  const folderPath = z.string().describe('A folder of the notes folder; "" is its top level')
  const notePath = z.string().min(1).describe('The path of a note or folder, e.g. "Semester 1/Intro" or "Semester 1/Intro.md"')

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

  server.registerTool('read_note', { description: "A note's text (Markdown).", inputSchema: { path: notePath }, annotations: read.annotations }, ({ path: given }) => {
    const p = noteAt(given)
    return text({ path: p, text: access.notes().read(p) })
  }
  )

  server.registerTool(
    'write_note',
    { description: "Replace a note's text (Markdown). Read it first with read_note to keep what is there.", inputSchema: { path: notePath, text: z.string() }, annotations: { idempotentHint: true } },
    ({ path: given, text: body }) => {
      const p = noteAt(given)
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
        'Create many folders and notes in one call, with the folders above them as needed, and show them in a space: for example the 16 weekly notes of a course. Each item has a path below `base` (e.g. "Class notes/Week 1") and is a folder or a note (with its text). All items are checked first: if one exists already and skip_existing is not set, or a name is not allowed, nothing is made. Give `space` (a space\'s path) to put what you made at the first level below `base` into the space as modules, in the group group_id, or in a new group called group_title.',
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
      if (space) {
        const { groups } = spaceAt(space)
        if (group_id && !groups.some((g) => g.id === group_id)) throw new Error(`There is no group ${group_id}`)
        keepHiddenGroupPrivate(space, groups.find((g) => g.id === group_id), items.map((item) => ({ kind: 'note', path: [base, item.path].filter(Boolean).join('/') })))
      }
      for (const item of planNewItems(notes, base, items, skip_existing === true)) {
        if (item.exists) skipped.push(item.path)
        else {
          if (item.kind === 'folder') notes.createFolder(item.folder, item.name)
          else notes.createNote(item.folder, item.name)
          if (item.kind === 'note' && item.text) notes.write(item.path, item.text)
          made.push(item.path)
        }
        topLevel.add(item.topLevel)
      }
      let shown = 0
      let undoToken: number | null = null
      if (space) {
        undoToken = edit(space, `Added ${made.length} items to "${space}"`, (s) => {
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
        }).undo_token
      } else changed({ summary: `Created ${made.length} items in "${base || 'the notes folder'}"` })
      return text({ created: made, skipped, shown_in_space: shown, ...(undoToken !== null && { undo_token: undoToken }) })
    }
  )

  server.registerTool(
    'rename_item',
    { description: 'Rename a note or folder. Spaces, their modules and the links in notes follow.', inputSchema: { path: notePath, name: z.string().min(1) } },
    ({ path: given, name }) => {
      const p = existing(given)
      service.checkRename(p)
      const to = access.notes().rename(p, name)
      relocate(p, to)
      changed({ summary: `Renamed "${p}" to "${to}"` })
      return text({ path: to })
    }
  )

  server.registerTool(
    'move_item',
    { description: 'Move a note or folder into another folder ("" for the top level). Spaces, their modules and the links in notes follow.', inputSchema: { path: notePath, folder: folderPath } },
    ({ path: given, folder }) => {
      const p = existing(given)
      service.checkFolderMove(p, folder)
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
    ({ path: given }) => {
      const p = existing(given)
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
    { description: 'What every new space starts with: color, pattern, background from a plug-in if one is set, whether it is playful (pop-in, cheering statistics), and autoSort: whether what is new in the folder of any space goes into a group by itself.', annotations: read.annotations },
    () => text(readSpaceDefaults(service.settings()[DEFAULTS]))
  )

  server.registerTool(
    'update_space_defaults',
    {
      description: 'Change what new spaces start with; spaces that exist keep theirs, but autoSort (new items of the folder go into a group by themselves) is for all spaces. Only what you give changes, but a color or pattern also removes a plug-in background.',
      inputSchema: { color: color.optional(), pattern: pattern.optional(), playful: z.boolean().optional(), autoSort: z.boolean().optional() },
      annotations: { idempotentHint: true }
    },
    ({ color: c, pattern: pt, playful, autoSort }) => {
      const now = readSpaceDefaults(service.settings()[DEFAULTS] ?? DEFAULT_SPACE_DEFAULTS)
      const next = { ...changedLook(now, c, pt), playful: playful ?? now.playful, autoSort: autoSort ?? now.autoSort }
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
        let undoToken: number | null = null
        if (space && spaces()[folder])
          undoToken = edit(folder, `Added ${paths.length} file${paths.length === 1 ? '' : 's'} to "${folder}"`, (s) => ({
            ...s,
            groups: [...s.groups, newGroup('Files', paths.map((path) => newModule({ kind: 'file', path })))]
          })).undo_token
        else changed({ summary: `Added ${paths.length} file${paths.length === 1 ? '' : 's'} to "${folder}"` })
        return text({ paths, ...(undoToken !== null && { undo_token: undoToken }) })
      }
    )

  // studying and statistics for the decks of a folder, a space or one of its groups
  const decksIn = (path: string, groupId?: string): DeckInfo[] => {
    const nodes = tree()
    if (groupId) {
      const group = spaceAt(path).groups.find((g) => g.id === groupId)
      if (!group) throw new Error(`There is no group ${groupId}`)
      return decksOfGroup(group, findFolderNode(nodes, path)?.children ?? [], service.decks())
    }
    const folder = findFolderNode(nodes, path)
    if (!folder) throw new Error(`There is no folder "${path}"`)
    return decksBelow(folder.children)
  }
  const scope = {
    path: z.string().min(1).describe('A folder or a space (its folder path)'),
    group_id: z.string().optional().describe('Only the decks of this group of the space, from get_space')
  }

  server.registerTool(
    'get_space_stats',
    {
      description: 'The numbers of all decks of a folder or space, or of one group of it: decks, cards, what is due today (new cards, learning cards and reviews, within the daily limits), and the share of cards that are well known (21 days or more between reviews; suspended cards are left out).',
      inputSchema: scope,
      annotations: read.annotations
    },
    ({ path: p, group_id }) => {
      const list = decksIn(p, group_id)
      const sum = (pick: (d: DeckInfo) => number): number => list.reduce((n, d) => n + pick(d), 0)
      const cards = sum((d) => d.total)
      const progress = { new: sum((d) => d.progress.new), learning: sum((d) => d.progress.learning), young: sum((d) => d.progress.young), mature: sum((d) => d.progress.mature), suspended: sum((d) => d.progress.suspended) }
      return text({
        decks: list.length,
        cards,
        due_today: cappedCounts(list, service.folderRooms()),
        progress,
        well_known_percent: wellKnownShare(progress)
      })
    }
  )

  server.registerTool(
    'study_next_in_space',
    {
      description:
        'The next card to study across all decks of a folder, a space or one of its groups, as study_next gives it for a deck: learning cards first, then reviews, then new ones, each deck with its own daily limits. Answer it with answer_card.',
      inputSchema: scope,
      annotations: { readOnlyHint: true }
    },
    ({ path: p, group_id }) => {
      const session = service.study(decksIn(p, group_id).map((d) => d.id), p)
      if (!session.item) return text({ done: true, left_today: session.counts, next_learning_card_at: session.nextLearningAt })
      const [again, hard, good, easy] = session.item.intervals
      return text({
        card_id: session.item.card.id,
        front: session.item.card.front,
        back: session.item.card.back,
        queue: session.item.queue,
        shown_as: session.item.presentation,
        next_interval_if: { again, hard, good, easy },
        left_today: session.counts
      })
    }
  )

  const forget = (list: readonly DeckInfo[], what: string) => {
    const done = list.flatMap((d) => {
      const undoToken = service.forgetDeck(d.id)
      if (undoToken === null) return []
      changed({ summary: `Made all cards of "${d.name}" new again`, undoToken })
      return [{ deck_id: d.id, deck: d.name, undo_token: undoToken }]
    })
    return { what, decks_reset: done.length, decks: done }
  }

  server.registerTool(
    'forget_in_space',
    {
      description:
        'Forget & relearn: make all cards of the decks of a folder, a space or one of its groups new again. Their review history stays. Ask the user first. Each deck can be taken back with undo_change and its undo_token.',
      inputSchema: scope,
      annotations: { destructiveHint: true }
    },
    ({ path: p, group_id }) => text(forget(decksIn(p, group_id), group_id ? `group ${group_id} of "${p}"` : `"${p}"`))
  )

  server.registerTool(
    'forget_decks',
    {
      description: 'Forget & relearn for these decks: all their cards are new again, the review history stays. Ask the user first. Each can be taken back with undo_change and its undo_token.',
      inputSchema: { deck_ids: z.array(z.number().int()).min(1).max(500) },
      annotations: { destructiveHint: true }
    },
    ({ deck_ids }) => {
      const all = service.decks()
      const list = deck_ids.map((id) => {
        const found = all.find((d) => d.id === id)
        if (!found) throw new Error(`There is no deck ${id}`)
        return found
      })
      return text(forget(list, `${list.length} decks`))
    }
  )

  server.registerTool(
    'undo_space_change',
    {
      description: 'Take back a change of spaces by the undo_token it returned as an undo token: groups, modules, color, icon and favorites go back as they were. Files and notes that were made stay. To take back several changes, start with the last one: a token puts back all spaces and the calendar as they were before its change.',
      inputSchema: { undo_token: z.number().int() }
    },
    ({ undo_token }) => {
      undoOnly(service, 'spaces', undo_token)
      changed({ summary: 'Took back a change of spaces' })
      return text({ undone: true })
    }
  )

  server.registerTool(
    'move_space_module',
    {
      description: 'Move a module to another space, or copy it (copy: true): into a group of that space by id, or into a new group called group_title.',
      inputSchema: {
        path,
        module_id: z.string(),
        to: z.string().min(1).describe('The space it goes to; a different one than path'),
        group_id: z.string().optional(),
        group_title: z.string().optional(),
        copy: z.boolean().optional()
      }
    },
    ({ path: from, module_id, to, group_id, group_title, copy }) => {
      if (from === to) throw new Error('Use update_space_module to move a module within a space')
      const source = spaceAt(from)
      spaceAt(to)
      const found = source.groups.flatMap((g) => g.modules).find((m) => m.id === module_id)
      if (!found) throw new Error(`There is no module ${module_id}`)
      const undoToken = undoPoint()
      const { id: _id, w, collapsed, private: _private, ...kind } = found
      const isPrivate = found.private === true || source.groups.some((g) => g.private && g.modules.includes(found))
      const exam = found.kind === 'exam' ? examOf(from, found) : null
      const copied: SpaceModule = { ...newModule(kind), ...(exam?.inCalendar && { eventId: exam.event.id, date: null }), w, collapsed, ...(isPrivate && { private: true }) }
      let after = spaces()[from]
      if (!copy) after = rememberShown({ ...source, groups: source.groups.map((g) => ({ ...g, modules: g.modules.filter((m) => m.id !== module_id) })) }, source)
      const target = spaces()[to]
      const into = group_id ? target.groups.find((g) => g.id === group_id) : undefined
      if (group_id && !into) throw new Error(`There is no group ${group_id}`)
      const placed: Space = into
        ? { ...target, groups: target.groups.map((g) => (g.id === into.id ? { ...g, modules: [...g.modules, copied] } : g)) }
        : { ...target, groups: [...target.groups, newGroup(group_title ?? 'Moved', [copied])] }
      saveSpaces({ ...spaces(), [from]: after, [to]: placed })
      changed({ summary: `${copy ? 'Copied' : 'Moved'} a module to "${to}"`, undoToken })
      return text({ from: describeSpace(from, after), to: describeSpace(to, placed), undo_token: undoToken })
    }
  )

  server.registerTool(
    'list_plugin_blocks',
    {
      description: 'The blocks that plug-ins that are on offer for a space, to put in with add_space_module as kind plugin, plugin_id and block_id. Empty while the window is not open or no plug-in has one.',
      annotations: read.annotations
    },
    () => text((access.pluginBlocks?.() ?? []).map((b) => ({ plugin_id: b.pluginId, block_id: b.id, title: b.title })))
  )

  server.registerTool(
    'get_current_view',
    {
      description:
        'Where the user is in the app right now: a deck (deck_id), a folder or a space (path; kind "space" when the folder is a space), a note, or another page. Use it to file what you make where the user is looking: a deck made while they are in a space goes in that space\'s folder (create_deck_in_folder), and you then offer to show it there.',
      annotations: read.annotations
    },
    () => {
      const view = access.currentView?.() ?? null
      if (!view) return text({ kind: 'unknown', note: 'The window is not open or has not said yet.' })
      const deck = typeof view.deckId === 'number' ? service.decks().find((d) => d.id === view.deckId) : undefined
      const isSpace = view.path !== undefined && spaces()[view.path] !== undefined
      return text({
        ...view,
        ...(deck && { deck: deck.name, folder: deck.folderPath }),
        // a deck inside a space's folder is in that space
        ...(deck?.folderPath && spaces()[deck.folderPath] ? { space: deck.folderPath } : {}),
        ...(view.path !== undefined && { is_space: isSpace })
      })
    }
  )

  server.registerTool(
    'search_notes',
    {
      description: 'Find notes by their name, then by a line in them, as the search in the app does. Returns paths, with the line and a snippet where the text matched.',
      inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(100).optional() },
      annotations: read.annotations
    },
    ({ query, limit }) => text(access.notes().search(query, limit ?? 30))
  )

  server.registerTool(
    'create_deck_in_folder',
    {
      description: 'Create a deck and file it in a folder (or a space\'s folder) at once. The name has no "::": there are no subdecks.',
      inputSchema: { name: z.string().min(1), folder: z.string().min(1), description: z.string().max(5000).optional() }
    },
    ({ name, folder, description: about }) => {
      if (name.includes('::')) throw new Error('A deck name has no "::"; file the deck in a folder instead')
      if (!folderExists(folder)) throw new Error(`There is no folder "${folder}"`)
      const deck = service.createDeck(name)
      if (about) service.setDeckLook(deck.id, { icon: null, cover: null, description: about })
      service.moveDeckToFolder(deck.id, folder, access.notes().tree())
      changed({ summary: `Created the deck "${deck.name}" in "${folder}"` })
      return text({ deck_id: deck.id, name: deck.name, folder })
    }
  )
}
