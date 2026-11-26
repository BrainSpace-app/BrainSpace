import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ExternalChange } from '../../shared/api'
import { readSpaces } from '../../shared/spaces'
import { Store } from '../db'
import { noteLines, registerSpaceTools } from '../mcpSpaces'
import { Notes } from '../notes'
import { Service } from '../service'

type Handler = (args: Record<string, unknown>) => { structuredContent?: Record<string, unknown> }

let dir: string
let service: Service
let notes: Notes
let tools: Record<string, Handler>
let reported: ExternalChange[]
let trashed: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mcp-spaces-'))
  service = new Service(new Store(join(dir, 'test.db')))
  notes = new Notes(join(dir, 'Notes'))
  tools = {}
  reported = []
  trashed = []
  registerSpaceTools(
    { registerTool: ((name: string, _config: unknown, handler: Handler) => void (tools[name] = handler)) as never },
    service,
    { notes: () => notes, trash: (path) => !!trashed.push(path) },
    (change) => reported.push(change)
  )
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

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
  call('add_space_group', { path: 'Math', title: 'Reading' })
  const group = groupsOf('Math')[0]
  call('add_space_module', { path: 'Math', group_id: group.id, module: { kind: 'note', path: 'Math/Intro.md' } })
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

it('reads, writes and creates notes', () => {
  call('create_folder', { parent: '', name: 'Math' })
  expect(call('create_note', { folder: 'Math', name: 'Intro', text: '# Hi' })).toEqual({ path: 'Math/Intro.md' })
  expect(call('write_note', { path: 'Math/Intro.md', text: '# Hello' })).toEqual({ path: 'Math/Intro.md', written: true })
  expect(call('read_note', { path: 'Math/Intro.md' })).toEqual({ path: 'Math/Intro.md', text: '# Hello' })
  expect(JSON.stringify(call('list_notes'))).toContain('Intro')
})

it('reads some lines of a note with their numbers, and the whole text unnumbered without them', () => {
  const made = notes.createNote('', 'Nets')
  notes.write(made, '# Nets\n\nLayers.\nWeights.\nGradients.')
  expect(call('read_note', { path: made, first_line: 3, last_line: 4 })).toEqual({ path: made, first_line: 3, last_line: 4, lines: 5, text: '3\tLayers.\n4\tWeights.', cut: false })
  expect(call('read_note', { path: made, first_line: 4 })).toMatchObject({ first_line: 4, last_line: 5, text: '4\tWeights.\n5\tGradients.' })
  expect(call('read_note', { path: made, last_line: 99 })).toMatchObject({ first_line: 1, last_line: 5 })
  expect(() => call('read_note', { path: made, first_line: 9 })).toThrow('5 lines')
  expect(() => call('read_note', { path: made, first_line: 4, last_line: 2 })).toThrow('before')
  expect(call('read_note', { path: made })).toEqual({ path: made, text: '# Nets\n\nLayers.\nWeights.\nGradients.' })
})

it('cuts a long range of lines after the last whole line that fits', () => {
  const body = Array.from({ length: 1000 }, (_, n) => `line ${n + 1} ${'x'.repeat(60)}`).join('\n')
  const read = noteLines(body, 1)
  expect(read.cut).toBe(true)
  expect(read.text.length).toBeLessThanOrEqual(30_000)
  expect(read.text.split('\n').at(-1)).toBe(`${read.last_line}\tline ${read.last_line} ${'x'.repeat(60)}`)
  const one = noteLines('y'.repeat(40_000), 1, 1)
  expect(one).toMatchObject({ first_line: 1, last_line: 1, cut: true })
  expect(one.text.length).toBe(30_000)
})

it('copies files from this computer into a folder and shows them in its space', () => {
  notes.createFolder('', 'Math')
  call('create_space', { path: 'Math', empty: true })
  const source = join(dir, 'slides.pdf')
  writeFileSync(source, 'pdf')
  expect(call('add_files_to_folder', { folder: 'Math', sources: [source], space: true })).toEqual({ paths: ['Math/slides.pdf'] })
  expect(groupsOf('Math')[0]).toMatchObject({ title: 'Files', modules: [{ kind: 'file' }] })
  expect(() => call('add_files_to_folder', { folder: 'Math', sources: ['relative.pdf'] })).toThrow('Not a file')
  expect(() => call('add_files_to_folder', { folder: 'Nope', sources: [source] })).toThrow('no folder')
})

it('reads and changes what new spaces start with', () => {
  expect(call('get_space_defaults')).toMatchObject({ color: 'sky', pattern: 'dots', playful: true })
  call('update_space_defaults', { color: 'sun', playful: false })
  expect(call('get_space_defaults')).toEqual({ color: 'sun', pattern: 'dots', playful: false })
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
  for (const kind of ['tiles', 'counts', 'progress', 'study', 'forget']) call('add_space_module', { path: 'Math', group_title: 'Numbers', module: { kind } })
  expect(groupsOf('Math').flatMap((g) => g.modules.map((m) => m.kind))).toEqual(['tiles', 'counts', 'progress', 'study', 'forget'])
})
