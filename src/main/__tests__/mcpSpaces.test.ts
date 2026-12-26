import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ExternalChange } from '../../shared/api'
import { sortNewIn } from '../../shared/spaceAutoSort'
import { readCalendarEvents } from '../../shared/calendar'
import { readSpaces } from '../../shared/spaces'
import { Store } from '../db'
import { registerSpaceTools } from '../mcpSpaces'
import { Notes } from '../notes'
import { Service } from '../service'

type Handler = (args: Record<string, unknown>) => { structuredContent?: Record<string, unknown> }

let dir: string
let store: Store
let service: Service
let notes: Notes
let tools: Record<string, Handler>
let reported: ExternalChange[]
let trashed: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mcp-spaces-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  notes = new Notes(join(dir, 'Notes'))
  tools = {}
  reported = []
  trashed = []
  registerSpaceTools(
    {
      registerTool: ((name: string, config: { inputSchema?: z.ZodRawShape }, handler: Handler) =>
        void (tools[name] = (args) => handler(config.inputSchema ? z.object(config.inputSchema).parse(args) : args))) as never
    },
    service,
    { notes: () => notes, trash: (path) => !!trashed.push(path) },
    (change) => reported.push(change)
  )
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const call = (name: string, args: Record<string, unknown> = {}): Record<string, unknown> => tools[name](args).structuredContent ?? {}
const groupsOf = (path: string): { id: string; title: string; modules: { id: string; kind: string }[] }[] =>
  (call('get_space', { path }).groups ?? []) as never

it('makes a folder a space from what it holds, and turns it back into a folder', () => {
  notes.createFolder('', 'Math')
  notes.createNote('Math', 'Intro')
  service.createDeck('Algebra')
  call('file_deck', { deck_id: service.decks()[0].id, folder: 'Math' })
  const space = call('create_space', { path: 'Math', color: 'mint', pattern: 'grid', favorite: true })
  expect(space).toMatchObject({ path: 'Math', color: 'mint', pattern: 'grid', favorite: true })
  expect(groupsOf('Math').map((g) => g.title)).toEqual(['Overview', 'Decks', 'Notes'])
  expect(readSpaces(service.settings().spaces).Math.color).toBe('mint')
  expect(() => call('create_space', { path: 'Math' })).toThrow('space already')
  call('delete_space', { path: 'Math' })
  expect(call('list_spaces').items).toEqual([])
  expect(service.settings().favoriteSpaces).toEqual([])
})

it('leaves the folder of the images out of the notes and of a new space', () => {
  notes.createNote('Math', 'Intro')
  notes.saveImage('Math/Intro.md', 'image/png', new Uint8Array([1]))
  expect(JSON.stringify(call('list_notes'))).not.toContain('attachments')
  call('create_space', { path: 'Math' })
  expect(groupsOf('Math').map((g) => g.title)).toEqual(['Overview', 'Notes'])
})

it('changes color, pattern and favorite, and tells the window', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  call('update_space', { path: 'Math', color: 'lilac', pattern: 'lines', favorite: true })
  expect(call('get_space', { path: 'Math' })).toMatchObject({ color: 'lilac', pattern: 'lines', favorite: true })
  expect(reported.length).toBeGreaterThan(1)
})

it('builds groups and modules: add, change, move and remove', () => {
  notes.createFolder('', 'Math')
  notes.createNote('Math', 'Intro')
  call('create_space', { path: 'Math', empty: true })
  const { group_id } = call('add_space_group', { path: 'Math', title: 'Reading' })
  const group = groupsOf('Math')[0]
  expect(group_id).toBe(group.id)
  const { module_id } = call('add_space_module', { path: 'Math', group_id: group.id, module: { kind: 'note', path: 'Math/Intro' } })
  expect(groupsOf('Math')[0].modules[0]).toMatchObject({ id: module_id, path: 'Math/Intro.md' })
  call('add_space_module', { path: 'Math', group_id: group.id, module: { kind: 'todo', title: 'Do', items: [{ text: 'a' }] }, width: 3 })
  call('add_space_module', { path: 'Math', group_title: 'Thoughts', module: { kind: 'text', html: '<p>hi</p>' } })
  expect(groupsOf('Math').map((g) => g.modules.length)).toEqual([2, 1])
  const [note, todo] = groupsOf('Math')[0].modules
  call('update_space_module', { path: 'Math', module_id: todo.id, title: 'Done', items: [{ text: 'a', done: true }, { text: 'b' }], width: 2 })
  const updated = groupsOf('Math')[0].modules[1] as unknown as { title: string; width: number; items: { done: boolean }[] }
  expect(updated).toMatchObject({ title: 'Done', width: 2 })
  expect(updated.items.map((i) => i.done)).toEqual([true, false])
  call('update_space_module', { path: 'Math', module_id: note.id, group_id: groupsOf('Math')[1].id })
  expect(groupsOf('Math').map((g) => g.modules.length)).toEqual([1, 2])
  call('update_space_group', { path: 'Math', group_id: groupsOf('Math')[1].id, title: 'Ideas', collapsed: true, before_group_id: groupsOf('Math')[0].id })
  expect(groupsOf('Math').map((g) => g.title)).toEqual(['Ideas', 'Reading'])
  call('remove_space_module', { path: 'Math', module_id: note.id })
  call('delete_space_group', { path: 'Math', group_id: groupsOf('Math')[1].id })
  expect(groupsOf('Math')).toHaveLength(1)
  expect(notes.read('Math/Intro.md')).toBe('')
})

it('refuses modules for things that are not there, and unknown spaces', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  expect(() => call('add_space_module', { path: 'Math', module: { kind: 'note', path: 'Math/Nope' } })).toThrow('no note')
  expect(() => call('add_space_module', { path: 'Math', module: { kind: 'deck', deck_id: 99 } })).toThrow('no deck')
  expect(() => call('get_space', { path: 'Other' })).toThrow('no space')
  expect(() => call('create_space', { path: 'Ghost' })).toThrow('no folder')
})

it('adds a link and changes its address, title and embedding, and takes only web addresses', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  const link = () => groupsOf('Math')[0].modules[0]
  const { module_id } = call('add_space_module', { path: 'Math', group_title: 'Videos', module: { kind: 'link', url: 'youtu.be/dQw4w9WgXcQ', title: 'Lecture' } })
  expect(link()).toMatchObject({ url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Lecture', embed: true })
  call('update_space_module', { path: 'Math', module_id, url: 'https://example.org/notes', embed: false })
  expect(link()).toMatchObject({ url: 'https://example.org/notes', title: 'Lecture', embed: false })
  call('update_space_module', { path: 'Math', module_id, title: 'Notes' })
  expect(link()).toMatchObject({ url: 'https://example.org/notes', title: 'Notes', embed: false })
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', '']) {
    expect(() => call('add_space_module', { path: 'Math', module: { kind: 'link', url } })).toThrow('not a web address')
    expect(() => call('update_space_module', { path: 'Math', module_id, url })).toThrow('not a web address')
  }
  expect(groupsOf('Math')[0].modules).toHaveLength(1)
  expect(link()).toMatchObject({ url: 'https://example.org/notes' })
})

it('lists what the space does not show yet, and adds it', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  notes.createNote('Math', 'Late')
  expect((call('get_space', { path: 'Math' }).not_shown_yet as unknown[]).length).toBe(1)
  call('show_unsorted_in_space', { path: 'Math' })
  expect((call('get_space', { path: 'Math' }).not_shown_yet as unknown[]).length).toBe(0)
})

it('keeps spaces, favorites and deck filing with their folders when renamed, moved and deleted', () => {
  notes.createFolder('', 'Math')
  notes.createFolder('', 'Archive')
  call('create_space', { path: 'Math', empty: true, favorite: true })
  expect(call('rename_item', { path: 'Math', name: 'Maths' })).toEqual({ path: 'Maths' })
  expect(Object.keys(readSpaces(service.settings().spaces))).toEqual(['Maths'])
  expect(call('move_item', { path: 'Maths', folder: 'Archive' })).toEqual({ path: 'Archive/Maths' })
  expect(service.settings().favoriteSpaces).toEqual(['Archive/Maths'])
  call('delete_item', { path: 'Archive/Maths' })
  expect(trashed).toEqual([notes.absolute('Archive/Maths')])
  expect(call('list_spaces').items).toEqual([])
  expect(service.settings().favoriteSpaces).toEqual([])
})

it('keeps the place to continue at when its folder is renamed and moved, and forgets it when deleted', () => {
  notes.createFolder('', 'Math')
  notes.createFolder('', 'Archive')
  notes.createNote('Math', 'Intro')
  service.setSetting('spaceResume', { Math: { kind: 'note', path: 'Math/Intro.md' } })
  call('rename_item', { path: 'Math', name: 'Maths' })
  expect(service.settings().spaceResume).toEqual({ Maths: { kind: 'note', path: 'Maths/Intro.md' } })
  call('move_item', { path: 'Maths', folder: 'Archive' })
  expect(service.settings().spaceResume).toEqual({ 'Archive/Maths': { kind: 'note', path: 'Archive/Maths/Intro.md' } })
  call('delete_item', { path: 'Archive/Maths/Intro.md' })
  expect(service.settings().spaceResume).toEqual({})
})

it('reads, writes and creates notes', () => {
  call('create_folder', { parent: '', name: 'Math' })
  expect(call('create_note', { folder: 'Math', name: 'Intro', text: '# Hi' })).toEqual({ path: 'Math/Intro.md' })
  expect(call('write_note', { path: 'Math/Intro.md', text: '# Hello' })).toEqual({ path: 'Math/Intro.md', written: true })
  expect(call('read_note', { path: 'Math/Intro.md' })).toEqual({ path: 'Math/Intro.md', text: '# Hello' })
  expect(JSON.stringify(call('list_notes'))).toContain('Intro')
})

it('finds a note by its path without ".md", and says when nothing is there', () => {
  call('create_note', { folder: '', name: 'Intro', text: '# Hi' })
  expect(call('read_note', { path: 'Intro' })).toEqual({ path: 'Intro.md', text: '# Hi' })
  expect(call('write_note', { path: 'Intro', text: '# Hello' })).toEqual({ path: 'Intro.md', written: true })
  expect(call('rename_item', { path: 'Intro', name: 'Start' })).toEqual({ path: 'Start.md' })
  call('create_folder', { parent: '', name: 'Math' })
  expect(call('move_item', { path: 'Start', folder: 'Math' })).toEqual({ path: 'Math/Start.md' })
  call('delete_item', { path: 'Math/Start' })
  expect(trashed).toEqual([notes.absolute('Math/Start.md')])
  expect(() => call('read_note', { path: 'Nope' })).toThrow('no note, file or folder "Nope"')
})

it('copies files from this computer into a folder and shows them in its space', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  const source = join(dir, 'slides.pdf')
  writeFileSync(source, 'pdf')
  expect(call('add_files_to_folder', { folder: 'Math', sources: [source], space: true })).toEqual({ paths: ['Math/slides.pdf'], undo_token: reported.at(-1)!.undoToken })
  expect(groupsOf('Math')[0]).toMatchObject({ title: 'Files', modules: [{ kind: 'file' }] })
  expect(() => call('add_files_to_folder', { folder: 'Math', sources: ['relative.pdf'] })).toThrow('Not a file')
  expect(() => call('add_files_to_folder', { folder: 'Nope', sources: [source] })).toThrow('no folder')
})

it('reads and changes what new spaces start with', () => {
  expect(call('get_space_defaults')).toMatchObject({ color: 'sky', pattern: 'dots', playful: true })
  call('update_space_defaults', { color: 'sun', playful: false, autoSort: false })
  expect(call('get_space_defaults')).toEqual({ color: 'sun', pattern: 'dots', playful: false, autoSort: false })
  notes.createFolder('', 'Math')
  expect(call('create_space', { path: 'Math', empty: true })).toMatchObject({ color: 'sun', pattern: 'dots' })
})

it('leaves out the tool that reads files when asked to', () => {
  const only: string[] = []
  registerSpaceTools({ registerTool: ((name: string) => void only.push(name)) as never }, service, { notes: () => notes, trash: () => true }, () => {}, { readFiles: false })
  expect(only).not.toContain('add_files_to_folder')
  expect(only).toContain('get_space_defaults')
})

it('lists the files of a folder and whether its space shows them', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  const source = join(dir, 'slides.pdf')
  writeFileSync(source, 'pdf')
  call('add_files_to_folder', { folder: 'Math', sources: [source] })
  expect(call('list_files', { folder: 'Math' }).items).toEqual([{ path: 'Math/slides.pdf', name: 'slides.pdf', bytes: 3, in_space: false }])
  call('show_unsorted_in_space', { path: 'Math' })
  expect(call('list_files', { folder: 'Math' }).items).toMatchObject([{ in_space: true }])
})


it('puts the parts of the statistics and the study and forget buttons in a space', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  for (const kind of ['tiles', 'counts', 'progress', 'study', 'forget', 'bookmarks']) call('add_space_module', { path: 'Math', group_title: 'Numbers', module: { kind } })
  expect(groupsOf('Math').flatMap((g) => g.modules.map((m) => m.kind))).toEqual(['tiles', 'counts', 'progress', 'study', 'forget', 'bookmarks'])
})

it('puts a calendar in a space, and keeps the space\'s events with it when its folder moves or it is a folder again', () => {
  notes.createFolder('', 'Uni')
  notes.createFolder('Uni', 'Math')
  call('create_space', { path: 'Uni/Math', empty: true })
  call('add_space_module', { path: 'Uni/Math', group_title: 'Plan', module: { kind: 'calendar' } })
  expect(groupsOf('Uni/Math')[0].modules.map((m) => m.kind)).toEqual(['calendar'])
  const exam = { id: 'e', kind: 'exam', title: 'Final', date: '2027-02-03', time: null, room: '', space: 'Uni/Math' }
  service.setSetting('calendar', [exam, { ...exam, id: 'other', space: null }])
  call('rename_item', { path: 'Uni/Math', name: 'Analysis' })
  expect((service.settings().calendar as { space: string | null }[]).map((e) => e.space)).toEqual(['Uni/Analysis', null])
  call('delete_space', { path: 'Uni/Analysis' })
  expect((service.settings().calendar as { space: string | null }[]).map((e) => e.space)).toEqual([null, null])
})

it('creates many folders and notes at once, with their texts, and shows them in a space', () => {
  notes.createFolder('', 'Italian')
  call('create_space', { path: 'Italian', empty: true })
  const items = [
    { path: 'Class notes/KW 44 · 26.10. – 01.11.', text: '# Italian · KW 44\n\n## Topic\n-' },
    { path: 'Class notes/KW 45 · 02.11. – 08.11.', text: '# Italian · KW 45' },
    { path: 'Class notes/Extras/Verbs', kind: 'note' },
    { path: 'Archive', kind: 'folder' }
  ]
  const result = call('create_items', { base: 'Italian', items, space: 'Italian', group_title: 'Lessons' })
  expect(result.created).toEqual([
    'Italian/Class notes/KW 44 · 26.10. – 01.11..md',
    'Italian/Class notes/KW 45 · 02.11. – 08.11..md',
    'Italian/Class notes/Extras/Verbs.md',
    'Italian/Archive'
  ])
  expect(notes.read('Italian/Class notes/KW 44 · 26.10. – 01.11..md')).toContain('## Topic')
  const group = groupsOf('Italian').find((g) => g.title === 'Lessons')!
  expect(group.modules.map((m) => [m.kind, (m as unknown as { path: string }).path])).toEqual([['folder', 'Italian/Class notes'], ['folder', 'Italian/Archive']])
  expect(result.shown_in_space).toBe(2)
})

it('stops at an item that exists, unless asked to skip it, and keeps folder names Windows can have', () => {
  call('create_items', { base: '', items: [{ path: 'A/One', text: 'x' }] })
  expect(() => call('create_items', { base: '', items: [{ path: 'A/One' }] })).toThrow('exists already')
  const again = call('create_items', { base: '', items: [{ path: 'A/One' }, { path: 'A/Two' }], skip_existing: true })
  expect(again).toMatchObject({ created: ['A/Two.md'], skipped: ['A/One.md'] })
  expect(notes.read('A/One.md')).toBe('x')
  expect(() => call('create_items', { base: '', items: [{ path: 'Week 1.', kind: 'folder' }] })).toThrow('end with a dot')
})

it('gives a space an icon, and undoes a change of spaces by its token', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true, icon: 'FlaskConical' })
  expect(call('get_space', { path: 'Math' }).icon).toBe('FlaskConical')
  call('update_space', { path: 'Math', color: 'sun', icon: null })
  expect(call('get_space', { path: 'Math' })).toMatchObject({ color: 'sun', icon: null })
  const token = reported.at(-1)!.undoToken!
  call('add_space_group', { path: 'Math', title: 'Later' })
  const addToken = reported.at(-1)!.undoToken!
  call('undo_space_change', { undo_token: addToken })
  expect(groupsOf('Math')).toEqual([])
  call('undo_space_change', { undo_token: token })
  expect(call('get_space', { path: 'Math' })).toMatchObject({ color: 'sky', icon: 'FlaskConical' })
  expect(() => call('create_space', { path: 'Math', icon: 'not-an-icon' })).toThrow()
})

it('studies, counts and forgets across the decks of a space or a group, with undo', () => {
  notes.createFolder('', 'Math')
  const a = service.createDeck('Algebra').id
  const b = service.createDeck('Sets').id
  service.addCard({ deckId: a, front: 'x', back: 'y', tags: '' })
  service.addCard({ deckId: b, front: 'p', back: 'q', tags: '' })
  call('file_deck', { deck_id: a, folder: 'Math' })
  call('file_deck', { deck_id: b, folder: 'Math' })
  call('create_space', { path: 'Math', empty: true })
  call('add_space_group', { path: 'Math', title: 'Only algebra' })
  const group = groupsOf('Math')[0]
  call('add_space_module', { path: 'Math', group_id: group.id, module: { kind: 'deck', deck_id: a } })
  expect(call('get_space_stats', { path: 'Math' })).toMatchObject({ decks: 2, cards: 2, due_today: { new: 2 } })
  expect(call('get_space_stats', { path: 'Math', group_id: group.id })).toMatchObject({ decks: 1, cards: 1 })
  const next = call('study_next_in_space', { path: 'Math', group_id: group.id })
  expect(next.front).toBe('x')
  service.answer(next.card_id as number, 4)
  expect(call('get_space_stats', { path: 'Math', group_id: group.id })).toMatchObject({ progress: { young: 1, mature: 0 }, well_known_percent: 0 })
  expect(call('study_next_in_space', { path: 'Math', group_id: group.id })).toMatchObject({ done: true })
  const forgot = call('forget_in_space', { path: 'Math', group_id: group.id })
  expect(forgot).toMatchObject({ decks_reset: 1 })
  expect(call('study_next_in_space', { path: 'Math', group_id: group.id }).front).toBe('x')
  expect(() => call('forget_decks', { deck_ids: [999] })).toThrow('no deck')
  expect(() => call('get_space_stats', { path: 'Nope' })).toThrow('no folder')
})

it('counts what is due in a folder within its daily limits, as studying it does', () => {
  notes.createFolder('', 'Math')
  const deck = call('create_deck_in_folder', { name: 'Algebra', folder: 'Math' }).deck_id as number
  for (const front of ['a', 'b', 'c']) service.addCard({ deckId: deck, front, back: 'x', tags: '' })
  service.setFolderOptions('Math', { newPerDay: 1, reviewsPerDay: null })
  const due = { new: 1, learning: 0, review: 0 }
  expect(call('get_space_stats', { path: 'Math' }).due_today).toEqual(due)
  expect(call('study_next_in_space', { path: 'Math' }).left_today).toEqual(due)
})

it('keeps a widget only for me when it goes to another space', () => {
  for (const path of ['A', 'B']) {
    notes.createFolder('', path)
    call('create_space', { path, empty: true })
  }
  for (const html of ['own', 'inside']) call('add_space_module', { path: 'A', group_title: html, module: { kind: 'text', html } })
  const spaces = readSpaces(service.settings().spaces)
  const [own, inside] = spaces.A.groups
  own.modules[0].private = true
  inside.private = true
  service.setSetting('spaces', spaces)
  expect(groupsOf('A')).toMatchObject([{ modules: [{ only_for_me: true }] }, { only_for_me: true }])
  for (const module of [own.modules[0], inside.modules[0]]) call('move_space_module', { path: 'A', module_id: module.id, to: 'B', group_title: 'G' })
  expect(readSpaces(service.settings().spaces).B.groups.flatMap((g) => g.modules.map((m) => m.private))).toEqual([true, true])
})

it('moves or copies a module to another space, lists plug-in blocks, finds notes and makes a deck in a folder', () => {
  notes.createFolder('', 'A')
  notes.createFolder('', 'B')
  notes.createNote('A', 'Verbs')
  notes.write('A/Verbs.md', 'the verb essere')
  call('create_space', { path: 'A', empty: true })
  call('create_space', { path: 'B', empty: true })
  call('add_space_module', { path: 'A', group_title: 'G', module: { kind: 'text', html: '<p>hi</p>' } })
  const mod = groupsOf('A')[0].modules[0]
  call('move_space_module', { path: 'A', module_id: mod.id, to: 'B', group_title: 'From A', copy: true })
  expect(groupsOf('A')[0].modules).toHaveLength(1)
  expect(groupsOf('B')[0].modules[0].kind).toBe('text')
  call('move_space_module', { path: 'A', module_id: mod.id, to: 'B', group_id: groupsOf('B')[0].id })
  expect(groupsOf('A')[0].modules).toHaveLength(0)
  expect(groupsOf('B')[0].modules).toHaveLength(2)
  expect(() => call('move_space_module', { path: 'A', module_id: 'x', to: 'A' })).toThrow('within a space')
  expect(call('list_plugin_blocks').items).toEqual([])
  expect((call('search_notes', { query: 'essere' }).items as { path: string }[])[0].path).toBe('A/Verbs.md')
  const made = call('create_deck_in_folder', { name: 'Tenses', folder: 'A' })
  expect(service.decks().find((d) => d.id === made.deck_id)?.folderPath).toBe('A')
  expect(() => call('create_deck_in_folder', { name: 'X::Y', folder: 'A' })).toThrow('::')
})

it('tells an assistant where the user is, so that what it makes goes into that space', () => {
  expect(call('get_current_view')).toMatchObject({ kind: 'unknown' })
  notes.createFolder('', 'Italian')
  call('create_space', { path: 'Italian', empty: true })
  const deck = call('create_deck_in_folder', { name: 'Verbs 2', folder: 'Italian' })
  let view: { kind: string; deckId?: number | null; path?: string } | null = { kind: 'space', path: 'Italian' }
  const seen: Record<string, Handler> = {}
  registerSpaceTools(
    { registerTool: ((name: string, _config: unknown, handler: Handler) => void (seen[name] = handler)) as never },
    service,
    { notes: () => notes, trash: () => true, currentView: () => view },
    () => {}
  )
  expect(seen.get_current_view({}).structuredContent).toMatchObject({ kind: 'space', path: 'Italian', is_space: true })
  view = { kind: 'deck', deckId: deck.deck_id as number }
  expect(seen.get_current_view({}).structuredContent).toMatchObject({ kind: 'deck', deck: 'Verbs 2', folder: 'Italian', space: 'Italian' })
})

const spaceWithExam = (path: string, exam: { id: string; date: string | null; eventId?: string }): void => {
  notes.createFolder('', path)
  service.setSetting('spaces', { [path]: { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: '', collapsed: false, modules: [{ kind: 'exam', title: '', w: 2, collapsed: false, ...exam }] }] } })
}
const examIn = (path: string) => readSpaces(service.settings().spaces)[path].groups[0].modules[0]

it('adds an exam countdown and changes its name and date, but takes no day that does not exist', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  const { module_id } = call('add_space_module', { path: 'Math', module: { kind: 'exam', title: 'Analysis', date: '2027-02-10' } })
  expect(groupsOf('Math')[0].modules[0]).toMatchObject({ kind: 'exam', name: 'Analysis', title: 'Analysis', date: '2027-02-10', width: 2 })
  call('update_space_module', { path: 'Math', module_id, date: '2027-02-12' })
  expect(groupsOf('Math')[0].modules[0]).toMatchObject({ title: 'Analysis', date: '2027-02-12' })
  call('update_space_module', { path: 'Math', module_id, title: 'Oral', date: null })
  expect(groupsOf('Math')[0].modules[0]).toMatchObject({ title: 'Oral', date: null })
  expect(() => call('update_space_module', { path: 'Math', module_id, date: '2027-02-30' })).toThrow('real day')
})

it('keeps the exam countdown and the calendar one exam, also in a copy and when it is taken back', () => {
  const exams = () => readCalendarEvents(service.settings().calendar).map((e) => [e.title, e.date, e.space])
  for (const name of ['Math', 'Stats']) {
    notes.createFolder('', name)
    call('create_space', { path: name, empty: true })
  }
  const { module_id } = call('add_space_module', { path: 'Math', module: { kind: 'exam', title: 'Analysis', date: '2027-02-10' } })
  expect(exams()).toEqual([['Analysis', '2027-02-10', 'Math']])
  expect(() => call('update_space_module', { path: 'Math', module_id, date: '2027-02-11', group_id: 'gone' })).toThrow('no group')
  expect(exams()).toEqual([['Analysis', '2027-02-10', 'Math']])
  call('update_space_module', { path: 'Math', module_id, date: '2027-02-12' })
  expect(exams()).toEqual([['Analysis', '2027-02-12', 'Math']])
  call('move_space_module', { path: 'Math', module_id, to: 'Stats', copy: true })
  expect(groupsOf('Stats').at(-1)!.modules[0]).toMatchObject({ title: 'Analysis', date: '2027-02-12' })
  call('update_space_module', { path: 'Math', module_id, date: null })
  expect(exams()).toEqual([])
})

it('does not touch the exam of another space when it names a countdown with the same id', () => {
  const calendar = () => readCalendarEvents(service.settings().calendar)
  const theirs = { id: 'exam-m', kind: 'exam', title: 'Algebra', date: '2027-02-10', time: null, room: '', space: 'Math' }
  spaceWithExam('Copy', { id: 'm', date: '2027-03-01' })
  service.setSetting('calendar', [theirs])
  call('update_space_module', { path: 'Copy', module_id: 'm', title: 'Oral' })
  expect(calendar()).toEqual([theirs, { ...theirs, id: 'exam-m@Copy', title: 'Oral', date: '2027-03-01', space: 'Copy' }])
  expect(examIn('Copy')).toMatchObject({ date: null, eventId: 'exam-m@Copy' })
  call('update_space_module', { path: 'Copy', module_id: 'm', date: null })
  expect(calendar()).toEqual([theirs])
  expect(examIn('Copy')).not.toHaveProperty('eventId')
})

it('keeps a countdown on the exam it had the day of when it moves that exam', () => {
  const exam = (id: string, date: string) => ({ id, kind: 'exam', title: id, date, time: null, room: '', space: 'Math' })
  spaceWithExam('Math', { id: 'm', date: '2099-03-01' })
  service.setSetting('calendar', [exam('early', '2099-02-01'), exam('late', '2099-03-01')])
  call('update_space_module', { path: 'Math', module_id: 'm', date: '2099-03-05' })
  expect(groupsOf('Math')[0].modules[0]).toMatchObject({ title: 'late', date: '2099-03-05' })
  call('update_space_module', { path: 'Math', module_id: 'm', date: null })
  expect(groupsOf('Math')[0].modules[0]).toMatchObject({ title: 'early', date: '2099-02-01' })
  expect(readCalendarEvents(service.settings().calendar)).toHaveLength(2)
})

it('says so when a countdown without its exam would show the same one again', () => {
  spaceWithExam('Math', { id: 'm', date: null, eventId: 'only' })
  service.setSetting('calendar', [{ id: 'only', kind: 'exam', title: 'Oral', date: '2099-03-01', time: null, room: '', space: 'Math' }])
  expect(() => call('update_space_module', { path: 'Math', module_id: 'm', date: null })).toThrow('delete_calendar_event with the id only')
  expect(examIn('Math')).toMatchObject({ eventId: 'only' })
})

it('remembers what an assistant removed, and takes over what the app sorted in by itself', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math' })
  const path = notes.createNote('Math', 'Intro')
  const { Math: made } = readSpaces(service.settings().spaces)
  service.setSetting('spaces', { Math: sortNewIn(made, [{ kind: 'note', entry: { kind: 'note', path, name: 'Intro' } }], [], true) })
  const { module_id } = call('add_space_module', { path: 'Math', group_title: 'Reading', module: { kind: 'note', path } })
  expect(groupsOf('Math').map((g) => [g.title, g.modules.map((m) => m.id)])).toEqual([
    ['Overview', [expect.any(String)]],
    ['Reading', [module_id]]
  ])
  service.setSetting('spaces', { Math: { ...readSpaces(service.settings().spaces).Math, seen: [] } })
  call('remove_space_module', { path: 'Math', module_id })
  expect(readSpaces(service.settings().spaces).Math.seen).toEqual([`note:${path}`])
})

describe('a background of a plug-in', () => {
  const background = 'plugin:nature/hills'
  const listed = (): unknown => (call('list_spaces').items as unknown[])[0]
  const setDefaults = (): void => service.setSetting('spaceDefaults', { color: 'mint', pattern: 'grid', background, playful: true, autoSort: true })
  const setSpace = (): void => service.setSetting('spaces', { Math: { color: 'mint', pattern: 'grid', background, groups: [] } })

  beforeEach(() => notes.createFolder('', 'Math'))

  it('is reported, and null without one', () => {
    setSpace()
    expect(listed()).toMatchObject({ color: 'mint', background })
    expect(call('get_space', { path: 'Math' })).toMatchObject({ color: 'mint', background })
    call('update_space', { path: 'Math', color: 'sun' })
    expect(listed()).toMatchObject({ background: null })
    expect(call('get_space', { path: 'Math' })).toMatchObject({ background: null })
  })

  it.each([{ color: 'sun' }, { pattern: 'dots' }, { color: 'mint' }])('is removed by update_space with %o, which undo takes back', (change) => {
    setSpace()
    expect(call('update_space', { path: 'Math', ...change })).toMatchObject({ color: 'mint', pattern: 'grid', ...change, background: null })
    expect(readSpaces(service.settings().spaces).Math).not.toHaveProperty('background')
    call('undo_space_change', { undo_token: reported.at(-1)!.undoToken! })
    expect(call('get_space', { path: 'Math' })).toMatchObject({ color: 'mint', pattern: 'grid', background })
  })

  it('stays when update_space changes something else', () => {
    setSpace()
    call('update_space', { path: 'Math', icon: 'Atom', favorite: true })
    expect(call('get_space', { path: 'Math' })).toMatchObject({ icon: 'Atom', background })
  })

  it.each([true, false])('comes from the defaults into a new space (empty: %s) unless a color or pattern is given', (empty) => {
    setDefaults()
    expect(call('create_space', { path: 'Math', empty })).toMatchObject({ color: 'mint', pattern: 'grid', background })
    call('delete_space', { path: 'Math' })
    expect(call('create_space', { path: 'Math', empty, pattern: 'dots' })).toMatchObject({ color: 'mint', pattern: 'dots', background: null })
  })

  it('stays in the defaults until a color or pattern is given', () => {
    setDefaults()
    expect(call('update_space_defaults', { playful: false })).toMatchObject({ playful: false, background })
    expect(call('get_space_defaults')).toMatchObject({ background })
    call('update_space_defaults', { color: 'sun' })
    expect(call('get_space_defaults')).toEqual({ color: 'sun', pattern: 'grid', playful: false, autoSort: true })
  })
})

describe('a group that is only for the user in a shared space', () => {
  const GROUPS = ['mine', 'ours']
  const mine = () => groupsOf('Math').find((g) => g.title === 'mine')!
  const ours = () => groupsOf('Math').find((g) => g.title === 'ours')!

  beforeEach(() => {
    notes.createFolder('', 'Math')
    notes.createFolder('Math', 'Private')
    notes.createNote('Math', 'Rings')
    notes.createNote('Math/Private', 'Diary')
    call('create_space', { path: 'Math', empty: true })
    for (const title of GROUPS) call('add_space_group', { path: 'Math', title })
    const spaces = readSpaces(service.settings().spaces)
    const groups = spaces.Math.groups.map((g) => (g.title === 'mine' ? { ...g, private: true } : g))
    service.setSetting('spaces', { ...spaces, Math: { ...spaces.Math, groups } })
    service.setSetting('sharedSpaces', { 's-00000000': 'Math' })
  })

  it('does not take what the others have', () => {
    const { id: deck } = service.createDeck('Algebra')
    const { id: sub } = service.createDeck('Groups', deck)
    call('file_deck', { deck_id: deck, folder: 'Math' })
    for (const module of [{ kind: 'note', path: 'Math/Rings' }, { kind: 'deck', deck_id: deck }, { kind: 'deck', deck_id: sub }])
      expect(() => call('add_space_module', { path: 'Math', group_id: mine().id, module })).toThrow('is shared with everyone in the space "Math"')
    expect(() => call('create_items', { base: 'Math', items: [{ path: 'Sums' }], space: 'Math', group_id: mine().id })).toThrow('is shared with everyone')
    expect(mine().modules).toEqual([])
    expect(() => notes.read('Math/Sums.md')).toThrow()

    const { module_id } = call('add_space_module', { path: 'Math', group_id: ours().id, module: { kind: 'note', path: 'Math/Rings' } })
    expect(() => call('update_space_module', { path: 'Math', module_id, group_id: mine().id })).toThrow('Math/Private')
    expect(ours().modules).toHaveLength(1)
  })

  it('takes what is only for the user, and what shows no content', () => {
    call('add_space_module', { path: 'Math', group_id: mine().id, module: { kind: 'note', path: 'Math/Private/Diary' } })
    call('add_space_module', { path: 'Math', group_id: mine().id, module: { kind: 'text', html: 'x' } })
    expect(mine().modules.map((m) => m.kind)).toEqual(['note', 'text'])
  })

  it('is not the one a module goes into without a group', () => {
    call('add_space_module', { path: 'Math', module: { kind: 'text', html: 'x' } })
    expect(mine().modules).toEqual([])
    expect(ours().modules).toHaveLength(1)
    call('delete_space_group', { path: 'Math', group_id: ours().id })
    call('add_space_module', { path: 'Math', module: { kind: 'text', html: 'y' } })
    expect(mine().modules).toEqual([])
    expect(groupsOf('Math')).toHaveLength(2)
  })
})

it('reads and writes only notes, so that a PDF is never overwritten', () => {
  notes.createFolder('', 'Uni')
  notes.createNote('', 'Uni')
  writeFileSync(join(dir, 'Notes', 'Uni', 'a.pdf'), 'pdf bytes')
  for (const path of ['Uni/a.pdf', 'Uni/a']) {
    expect(() => call('write_note', { path, text: 'gone' })).toThrow('note')
    expect(() => call('read_note', { path })).toThrow('note')
  }
  expect(notes.read('Uni/a.pdf')).toBe('pdf bytes')
  call('write_note', { path: 'Uni', text: 'hello' })
  expect(call('read_note', { path: 'Uni.md' })).toEqual({ path: 'Uni.md', text: 'hello' })
})

it('returns with every change of a space the token that takes it back', () => {
  notes.createFolder('', 'Math')
  notes.createFolder('', 'Art')
  const source = join(dir, 'slides.pdf')
  writeFileSync(source, 'x')
  call('create_space', { path: 'Art', empty: true })
  const undoable = (name: string, args: Record<string, unknown>): Record<string, unknown> => {
    const before = service.settings().spaces
    const result = call(name, args)
    const after = service.settings().spaces
    expect(after, name).not.toEqual(before)
    expect(result.undo_token, name).toBe(reported.at(-1)!.undoToken)
    call('undo_space_change', { undo_token: result.undo_token })
    expect(service.settings().spaces, name).toEqual(before)
    service.setSetting('spaces', after)
    return result
  }
  undoable('create_space', { path: 'Math', empty: true })
  const group_id = undoable('add_space_group', { path: 'Math', title: 'A' }).group_id
  const module_id = undoable('add_space_module', { path: 'Math', module: { kind: 'text', html: 'x' }, group_id }).module_id
  undoable('update_space', { path: 'Math', color: 'rose' })
  undoable('update_space_group', { path: 'Math', group_id, title: 'B' })
  undoable('update_space_module', { path: 'Math', module_id, html: 'y' })
  undoable('move_space_module', { path: 'Math', module_id, to: 'Art' })
  undoable('create_items', { base: 'Math', items: [{ path: 'One' }], space: 'Math' })
  undoable('add_files_to_folder', { folder: 'Math', sources: [source], space: true })
  notes.createNote('Math', 'Two')
  undoable('show_unsorted_in_space', { path: 'Math' })
  undoable('remove_space_module', { path: 'Art', module_id: groupsOf('Art')[0].modules[0].id })
  undoable('delete_space_group', { path: 'Math', group_id })
  undoable('delete_space', { path: 'Math' })
})

it('does not take back a change of cards or of the calendar as a change of spaces', () => {
  const calendar = service.rememberSettings(['calendar'])
  expect(() => call('undo_space_change', { undo_token: calendar })).toThrow('undo_calendar_change')
  const card = service.addCard({ deckId: service.createDeck('D').id, front: 'a', back: 'b', tags: '' })
  const deleted = service.deleteCards([card.id])
  expect(() => call('undo_space_change', { undo_token: deleted })).toThrow('undo_change')
  expect(() => call('undo_space_change', { undo_token: 999 })).toThrow('no longer')
  service.undoChange(deleted)
  expect(service.getCard(card.id).front).toBe('a')
})

it('puts only plug-in widgets on offer and stored images in a space', () => {
  notes.createFolder('', 'Math')
  const seen: Record<string, Handler> = {}
  registerSpaceTools(
    { registerTool: ((name: string, _config: unknown, handler: Handler) => void (seen[name] = handler)) as never },
    service,
    { notes: () => notes, trash: () => true, pluginBlocks: () => [{ pluginId: 'clock', id: 'time', title: 'Time' }] },
    () => {},
    { hasImage: (name) => name === 'there.png' }
  )
  seen.create_space({ path: 'Math', empty: true })
  const add = (module: Record<string, unknown>) => seen.add_space_module({ path: 'Math', module }).structuredContent!
  expect(() => add({ kind: 'plugin', plugin_id: 'clock', block_id: 'gone' })).toThrow('list_plugin_blocks')
  expect(() => add({ kind: 'image', image: 'gone.png' })).toThrow('no image')
  expect(groupsOf('Math')).toEqual([])
  add({ kind: 'plugin', plugin_id: 'clock', block_id: 'time' })
  add({ kind: 'image' })
  const { module_id } = add({ kind: 'image', image: 'there.png' })
  expect(() => seen.update_space_module({ path: 'Math', module_id, image: 'gone.png' })).toThrow('no image')
  expect(groupsOf('Math')[0].modules).toHaveLength(3)
})

it('makes no item when one of them cannot be made', () => {
  notes.createFolder('', 'Uni')
  call('create_space', { path: 'Uni', empty: true })
  notes.createNote('', 'Taken')
  const before = notes.tree()
  const refused = (args: Record<string, unknown>, message: string): void => {
    expect(() => call('create_items', args)).toThrow(message)
    expect(notes.tree()).toEqual(before)
  }
  refused({ base: 'New', items: [{ path: 'ok' }, { path: 'ok' }] }, 'New/ok.md')
  refused({ base: 'New', items: [{ path: 'ok' }, { path: 'a?b' }] }, 'cannot contain')
  refused({ base: 'New', items: [{ path: 'W/1' }, { path: 'W', kind: 'folder' }] }, 'New/W')
  refused({ base: '', items: [{ path: 'ok' }, { path: 'Taken.md/x' }] }, 'not a folder')
  refused({ base: '', items: [{ path: 'ok' }, { path: '../x' }] }, 'Not a path')
  refused({ base: 'New', items: [{ path: 'ok' }], space: 'Uni', group_id: 'gone' }, 'no group')
  refused({ base: 'New', items: [{ path: 'ok' }], space: 'Gone' }, 'no space')
  expect(call('create_items', { base: 'New', items: [{ path: 'ok' }, { path: 'ok' }], skip_existing: true })).toMatchObject({ created: ['New/ok.md'], skipped: ['New/ok.md'] })
})

it('checks the names of new items as they are made, without spaces around them', () => {
  notes.createFolder('', 'Uni')
  call('create_space', { path: 'Uni', empty: true })
  const before = notes.tree()
  expect(() => call('create_items', { base: 'Uni', items: [{ path: 'ok' }, { path: 'ok ' }] })).toThrow('nothing was made')
  expect(notes.tree()).toEqual(before)
  expect(call('create_items', { base: 'Uni', items: [{ path: 'Week 1 / Intro ' }, { path: ' Plan ' }], space: 'Uni' })).toMatchObject({
    created: ['Uni/Week 1/Intro.md', 'Uni/Plan.md'],
    shown_in_space: 2
  })
})

it('refuses new items that differ only in capitals, which are one file on macOS and Windows', () => {
  const before = notes.tree()
  expect(() => call('create_items', { base: '', items: [{ path: 'ok' }, { path: 'Intro' }, { path: 'intro' }] })).toThrow('nothing was made')
  expect(() => call('create_items', { base: '', items: [{ path: 'Caf\u00e9' }, { path: 'Cafe\u0301' }] })).toThrow('nothing was made')
  expect(notes.tree()).toEqual(before)
})
