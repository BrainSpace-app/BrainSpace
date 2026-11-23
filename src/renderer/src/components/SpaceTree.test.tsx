// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act, useCallback, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMediaBase, type BrainSpaceApi, type DeckInfo, type SpaceInfo } from '../../../shared/api'
import { allNotes, isWithin, linkedNote, linkTargets, movedPath, NOTE_EXTENSION, noteName, parentPath, relink, type NoteEntry } from '../../../shared/notes'
import { onNotesChanged } from '../noteSession'
import { Note } from '../views/Note'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { SpaceTree } from './SpaceTree'

ignoreSelectionChange()

// A space's tree and a note's page against decks and a notes folder kept in memory (main/notes.ts has the disk's
// tests).

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** The notes folder: each note's path and text, and the folders. */
let files: Map<string, string>
let folders: Set<string>
let root: Root
let host: HTMLElement

function tree(folder: string): NoteEntry[] {
  const inside = (path: string): boolean => parentPath(path) === folder
  const byName = (a: NoteEntry, b: NoteEntry): number => a.name.localeCompare(b.name, undefined, { numeric: true })
  return [
    ...[...folders].filter(inside).map((path): NoteEntry => ({ kind: 'folder', path, name: path.split('/').at(-1)!, children: tree(path) })).sort(byName),
    ...[...files.keys()].filter(inside).map((path): NoteEntry => ({ kind: 'note', path, name: noteName(path.split('/').at(-1)!), modified: 0 })).sort(byName)
  ]
}

const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)

/** As the main process does: the file or folder goes to its new path, and the links in every note follow. */
function relocate(from: string, to: string): string {
  const before = allNotes(tree(''))
  files = new Map([...files].map(([p, text]) => [movedPath(p, from, to), relink(text, before, (path) => movedPath(path, from, to))]))
  folders = new Set([...folders].map((p) => movedPath(p, from, to)))
  return to
}

const deck = (id: number, name: string, parentId: number | null, spaceId: number | null, review = 0): DeckInfo => ({
  id,
  name,
  parentId,
  spaceId,
  path: name,
  depth: parentId === null ? 0 : 1,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review },
  total: review
})

const space: SpaceInfo = {
  id: 7,
  name: 'Biology',
  color: '#6FD3A8',
  examDate: null,
  notesFolder: 'Bio',
  collectionId: null,
  position: 0,
  deckIds: [1],
  counts: { new: 0, learning: 0, review: 12 },
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  total: 12,
  noteCount: 5
}
const otherSpace: SpaceInfo = { ...space, id: 8, name: 'Languages', notesFolder: 'Lang', deckIds: [4] }

let decks: DeckInfo[]
let moves: [number, number | null][]

beforeEach(() => {
  folders = new Set(['Bio', 'Bio/Neuroscience', 'Bio/Neuroscience/Lectures', 'Bio/Spanish'])
  files = new Map([
    ['Bio/Neuroscience/Synapses.md', ''],
    ['Bio/Neuroscience/Lectures/Week 1.md', '# Neurons\n\nThey **fire**.'],
    ['Bio/Spanish/Verbs.md', ''],
    ['Bio/Spanish/Nouns.md', ''],
    ['Bio/Inbox.md', ''],
    ['Elsewhere.md', '']
  ])
  // tree order, as decks() lists them
  decks = [deck(1, 'Cells', null, 7, 12), deck(2, 'Mitosis', 1, 7), deck(3, 'Organs', 1, 7), deck(4, 'Verbs', null, 8)]
  moves = []
  const api: Partial<BrainSpaceApi> = {
    noteTree: () => Promise.resolve(tree('')),
    noteDates: () => Promise.resolve({ created: 0, modified: 0 }),
    readNote: (path) => Promise.resolve(files.get(path)!),
    writeNote: (path, text) => Promise.resolve(void files.set(path, text)),
    createNote: (folder, name) => {
      const path = join(folder, name + NOTE_EXTENSION)
      files.set(path, '')
      return Promise.resolve(path)
    },
    createNoteFolder: (parent, name) => {
      const path = join(parent, name)
      folders.add(path)
      return Promise.resolve(path)
    },
    renameNote: (path, name) => Promise.resolve(relocate(path, join(parentPath(path), files.has(path) ? name + NOTE_EXTENSION : name))),
    moveNote: (path, folder) => Promise.resolve(relocate(path, join(folder, path.split('/').at(-1)!))),
    noteBacklinks: (path) => {
      const notes = allNotes(tree(''))
      return Promise.resolve(notes.flatMap((note) => {
        const line = files.get(note.path)!.split('\n').find((l) => linkTargets(l).some((target) => linkedNote(notes, target)?.path === path))
        return line === undefined || note.path === path ? [] : [{ path: note.path, name: note.name, line }]
      }))
    },
    saveNoteImage: (_path, mediaType) => Promise.resolve(`attachments/pasted.${mediaType.split('/')[1]}`),
    deleteNote: (path) => {
      for (const p of [...files.keys()]) if (isWithin(p, path)) files.delete(p)
      for (const p of [...folders]) if (isWithin(p, path)) folders.delete(p)
      return Promise.resolve()
    },
    createDeck: (name, parentId, spaceId) => {
      const made = deck(decks.length + 1, name, parentId, spaceId ?? null)
      decks = [...decks, made]
      return Promise.resolve(made)
    },
    moveDeckToSpace: (id, spaceId) => {
      decks = decks.map((d) => (d.id === id ? { ...d, spaceId, folderPath: null } : d))
      return Promise.resolve()
    },
    moveDeckToFolder: (id, folder) => {
      moves.push([id, null])
      decks = decks.map((d) => d.id === id ? { ...d, parentId: null, folderPath: folder === 'Bio' ? null : folder } : d)
      return Promise.resolve()
    },
    moveDeck: (id, parentId) => {
      moves.push([id, parentId])
      return Promise.resolve()
    },
    setSetting: () => Promise.resolve()
  }
  window.api = api as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
})

/** The tree as the app shows it: it reads the notes folder again after each change, as App does. */
function Tree({
  activeNote = null,
  activeDeckId = null,
  onOpenNote = vi.fn(),
  onOpenDeck = vi.fn(),
  onNoteMoved = vi.fn(),
  onDeleteDeck = vi.fn()
}: {
  activeNote?: string | null
  activeDeckId?: number | null
  onOpenNote?: (path: string) => void
  onOpenDeck?: (id: number) => void
  onNoteMoved?: (from: string, to: string | null) => void
  onDeleteDeck?: (deck: DeckInfo) => void
}) {
  const [notes, setNotes] = useState<NoteEntry[]>(() => tree(''))
  const [shownDecks, setShownDecks] = useState(decks)
  const reloadNotes = useCallback(async () => setNotes(await window.api.noteTree()), [])
  useEffect(() => onNotesChanged(() => void reloadNotes()), [reloadNotes])
  return (
    <SpaceTree
      space={space}
      spaces={[space, otherSpace]}
      decks={shownDecks}
      notes={notes}
      activeDeckId={activeDeckId}
      activeNote={activeNote}
      onOpenDeck={onOpenDeck}
      onOpenNote={onOpenNote}
      onNoteMoved={onNoteMoved}
      onDeleteDeck={onDeleteDeck}
      onForgetDeck={vi.fn()}
      onPrintDeck={vi.fn()}
      onShareDeck={vi.fn()}
      onImportDeckFile={vi.fn()}
      reload={() => Promise.resolve(setShownDecks(decks))}
      reloadNotes={reloadNotes}
      notify={vi.fn()}
      newDeckRequest={0}
    />
  )
}

const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const treeRows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')]

/** Each row's text: its name, then a deck's cards due or nothing. */
const rows = (): string[] => treeRows().map((row) => row.textContent.trim())

const row = (name: string): HTMLElement => treeRows().find((r) => [...r.querySelectorAll('span')].some((s) => s.textContent === name))!

const typeInto = (input: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  // past React's own value tracking, as typing does
  Reflect.set(Object.getPrototypeOf(input) as object, 'value', value, input)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const key = (element: Element, name: string): void => {
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  })
}

async function showTree(props: Parameters<typeof Tree>[0] = {}) {
  const onOpenNote = props.onOpenNote ?? vi.fn()
  const onOpenDeck = props.onOpenDeck ?? vi.fn()
  const onNoteMoved = props.onNoteMoved ?? vi.fn()
  act(() => root.render(<Tree {...props} onOpenNote={onOpenNote} onOpenDeck={onOpenDeck} onNoteMoved={onNoteMoved} />))
  await settle()
  return { onOpenNote, onOpenDeck, onNoteMoved }
}

/** Opens the "+ Add" menu and picks one of its items. */
async function addFromMenu(item: string): Promise<void> {
  key(host.querySelector('[aria-label="Add to this space"]')!, 'Enter')
  await settle()
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === item)!
  act(() => option.click())
  await settle()
}

async function addToFolder(folder: string, item: string): Promise<void> {
  key(host.querySelector(`[aria-label='Add to “${folder}”']`)!, 'Enter')
  await settle()
  const options = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  expect(options.map((option) => option.textContent)).toEqual(['New deck', 'New note'])
  expect(host.querySelector('form input')).toBeNull()
  act(() => options.find((option) => option.textContent === item)!.click())
  await settle()
  expect(document.activeElement).toBe(host.querySelector('form input'))
}

async function submitName(name: string): Promise<void> {
  const input = host.querySelector<HTMLInputElement>('form input')!
  act(() => typeInto(input, name))
  act(() => input.form!.requestSubmit())
  await settle()
}

describe('SpaceTree', () => {
  it('shows the space’s decks with the cards due, then its folders and notes, and nothing from elsewhere', async () => {
    await showTree()
    expect(rows()).toEqual(['Cells12', 'Neuroscience', 'Spanish', 'Inbox'])
    expect(treeRows().map((r) => r.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false', null])
  })

  it('moves a deck into a shared folder and back using the organize menu', async () => {
    await showTree()
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Organize Cells"]')!.click())
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Move to Neuroscience')!.click())
    await settle()
    expect(decks.find((d) => d.id === 1)?.folderPath).toBe('Bio/Neuroscience')
    expect(row('Cells').getAttribute('aria-level')).toBe('2')
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Organize Cells"]')!.click())
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'Move to Contents')!.click())
    await settle()
    expect(row('Cells').getAttribute('aria-level')).toBe('1')
  })

  it('moves a top-level deck and a note to another space from the organize menu, but not a folder', async () => {
    await showTree()
    const items = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    const organize = (name: string): void => act(() => host.querySelector<HTMLButtonElement>(`[aria-label="Organize ${name}"]`)!.click())
    organize('Neuroscience')
    expect(items().some((b) => b.textContent === 'Move to space “Languages”')).toBe(false)
    organize('Inbox')
    act(() => items().find((b) => b.textContent === 'Move to space “Languages”')!.click())
    await settle()
    expect(files.has('Lang/Inbox.md')).toBe(true)
    expect(files.has('Bio/Inbox.md')).toBe(false)
    organize('Cells')
    act(() => items().find((b) => b.textContent === 'Move to space “Languages”')!.click())
    await settle()
    expect(decks.find((d) => d.id === 1)?.spaceId).toBe(8)
  })

  it('creates a deck inside a folder from its organize menu', async () => {
    await showTree()
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Organize Neuroscience"]')!.click())
    act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === 'New deck')!.click())
    await submitName('Neurons')
    expect(decks.find((d) => d.name === 'Neurons')).toMatchObject({ folderPath: 'Bio/Neuroscience', spaceId: 7 })
    expect(row('Neurons').getAttribute('aria-level')).toBe('2')
  })

  it('expands the shared folders around an active subdeck', async () => {
    decks = decks.map((d) => d.id === 1 ? { ...d, folderPath: 'Bio/Neuroscience/Lectures' } : d)
    await showTree({ activeDeckId: 2 })
    expect(row('Mitosis').getAttribute('aria-level')).toBe('4')
    expect(row('Mitosis').getAttribute('aria-selected')).toBe('true')
  })

  it('opens a folder on click and a deck with its chevron, showing what is inside, indented', async () => {
    await showTree()
    act(() => row('Neuroscience').click())
    act(() => row('Cells').querySelector<HTMLButtonElement>('[aria-label="Expand Cells"]')!.click())
    expect(rows()).toEqual(['Cells12', 'Mitosiscards', 'Organscards', 'Neuroscience', 'Lectures', 'Synapses', 'Spanish', 'Inbox'])
    expect([row('Synapses').style.paddingLeft, row('Mitosis').style.paddingLeft]).toEqual(['26px', '26px'])
  })

  it('opens a deck’s dashboard and a note on click', async () => {
    const { onOpenDeck, onOpenNote } = await showTree()
    act(() => row('Cells').click())
    act(() => row('Inbox').click())
    expect(onOpenDeck).toHaveBeenCalledWith(1)
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Inbox.md')
  })

  it('moves with the arrow keys, opens and closes with right and left, and opens with Enter', async () => {
    const { onOpenNote } = await showTree()
    row('Cells').focus()
    key(row('Cells'), 'ArrowRight')
    expect(rows().slice(0, 3)).toEqual(['Cells12', 'Mitosiscards', 'Organscards'])
    key(row('Cells'), 'ArrowRight')
    expect(document.activeElement).toBe(row('Mitosis'))
    key(row('Mitosis'), 'ArrowLeft')
    expect(document.activeElement).toBe(row('Cells'))
    key(row('Cells'), 'ArrowLeft')
    expect(rows()).toEqual(['Cells12', 'Neuroscience', 'Spanish', 'Inbox'])
    key(row('Cells'), 'End')
    expect(document.activeElement).toBe(row('Inbox'))
    key(row('Inbox'), 'ArrowUp')
    expect(document.activeElement).toBe(row('Spanish'))
    key(row('Spanish'), 'ArrowDown')
    key(row('Inbox'), 'Enter')
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Inbox.md')
  })

  it('opens the folders around the open note and the decks around the open deck, and marks them', async () => {
    await showTree({ activeNote: 'Bio/Neuroscience/Lectures/Week 1.md', activeDeckId: 3 })
    expect(rows()).toEqual(['Cells12', 'Mitosiscards', 'Organscards', 'Neuroscience', 'Lectures', 'Week 1', 'Synapses', 'Spanish', 'Inbox'])
    expect(row('Week 1').getAttribute('aria-selected')).toBe('true')
    expect(row('Organs').getAttribute('aria-selected')).toBe('true')
  })

  it('adds a deck at the top of the space from “+ Add”', async () => {
    const { onOpenDeck } = await showTree()
    await addFromMenu('New deck')
    await submitName('Genetics')
    expect(decks.at(-1)).toMatchObject({ name: 'Genetics', parentId: null, spaceId: 7 })
    expect(onOpenDeck).toHaveBeenCalledWith(5)
  })

  it('adds a note in the space’s folder from “+ Add”, and in a folder from its row', async () => {
    const { onOpenNote } = await showTree()
    await addFromMenu('New note')
    await submitName('Plants')
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Plants.md')
    await addToFolder('Spanish', 'New note')
    await submitName('Adjectives')
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Spanish/Adjectives.md')
    expect(files.get('Bio/Spanish/Adjectives.md')).toBe('')
    expect(rows()).toContain('Adjectives')
  })

  it('adds a deck inside a folder from its plus menu without opening the folder row', async () => {
    const { onOpenDeck, onOpenNote } = await showTree()
    await addToFolder('Spanish', 'New deck')
    expect(row('Spanish').getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelectorAll('form input')).toHaveLength(1)
    expect(onOpenDeck).not.toHaveBeenCalled()
    expect(onOpenNote).not.toHaveBeenCalled()
    await submitName('Grammar')
    expect(decks.at(-1)).toMatchObject({ name: 'Grammar', parentId: null, spaceId: 7, folderPath: 'Bio/Spanish' })
    expect(onOpenDeck).toHaveBeenCalledWith(5)
  })

  it('cancels a folder plus menu without creating an item or toggling the folder', async () => {
    await showTree()
    const before = row('Spanish').getAttribute('aria-expanded')
    key(host.querySelector('[aria-label="Add to “Spanish”"]')!, 'Enter')
    await settle()
    key(document.querySelector('[role="menu"]')!, 'Escape')
    await settle()
    expect(row('Spanish').getAttribute('aria-expanded')).toBe(before)
    expect(host.querySelector('form input')).toBeNull()
    expect(decks).toHaveLength(4)
  })

  it('adds a folder from “+ Add”', async () => {
    await showTree()
    await addFromMenu('New folder')
    await submitName('Chemistry')
    expect(rows()).toEqual(['Cells12', 'Chemistry', 'Neuroscience', 'Spanish', 'Inbox'])
  })

  it('renames a folder once and reports where it went', async () => {
    const { onNoteMoved } = await showTree()
    act(() => {
      row('Spanish').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
    act(() => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Rename…')!.click())
    const input = host.querySelector<HTMLInputElement>('[role="treeitem"] input')!
    act(() => typeInto(input, 'Español'))
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(onNoteMoved).toHaveBeenCalledTimes(1)
    expect(onNoteMoved).toHaveBeenCalledWith('Bio/Spanish', 'Bio/Español')
    expect(rows()).toEqual(['Cells12', 'Español', 'Neuroscience', 'Inbox'])
  })

  const drag = (element: Element, type: string): void => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { dataTransfer: { setData: vi.fn(), effectAllowed: '', dropEffect: '' } })
    act(() => {
      element.dispatchEvent(event)
    })
  }
  const contents = (): Element => [...host.querySelectorAll('span')].find((s) => s.textContent === 'Contents')!.parentElement!

  it('moves a note into the folder it is dropped on, and back to the top of the space on “Contents”', async () => {
    const { onNoteMoved } = await showTree()
    drag(row('Inbox'), 'dragstart')
    drag(row('Spanish'), 'dragover')
    drag(row('Spanish'), 'drop')
    await settle()
    expect(onNoteMoved).toHaveBeenCalledWith('Bio/Inbox.md', 'Bio/Spanish/Inbox.md')
    expect(rows()).toEqual(['Cells12', 'Neuroscience', 'Spanish', 'Inbox', 'Nouns', 'Verbs'])

    drag(row('Verbs'), 'dragstart')
    drag(contents(), 'dragover')
    drag(contents(), 'drop')
    await settle()
    expect([...files.keys()]).toContain('Bio/Verbs.md')
  })

  it('drops a deck into a shared folder alongside notes and moves it back out', async () => {
    await showTree()
    drag(row('Cells'), 'dragstart')
    drag(row('Spanish'), 'dragover')
    drag(row('Spanish'), 'drop')
    await settle()
    expect(row('Cells').getAttribute('aria-level')).toBe('2')
    expect(row('Verbs').getAttribute('aria-level')).toBe('2')
    drag(row('Cells'), 'dragstart')
    drag(contents(), 'drop')
    await settle()
    expect(row('Cells').getAttribute('aria-level')).toBe('1')
  })

  it('nests a deck dropped on another deck, and takes a subdeck back to the top on “Contents”', async () => {
    await showTree({ activeDeckId: 2 })
    drag(row('Mitosis'), 'dragstart')
    drag(row('Organs'), 'dragover')
    drag(row('Organs'), 'drop')
    drag(row('Organs'), 'dragstart')
    drag(contents(), 'dragover')
    drag(contents(), 'drop')
    await settle()
    expect(moves).toEqual([[2, 3], [3, null]])
  })

  it('does not take a folder into itself, nor a note into a deck', async () => {
    const { onNoteMoved } = await showTree({ activeNote: 'Bio/Neuroscience/Lectures/Week 1.md' })
    drag(row('Neuroscience'), 'dragstart')
    drag(row('Lectures'), 'drop')
    drag(row('Inbox'), 'dragstart')
    drag(row('Cells'), 'drop')
    await settle()
    expect(onNoteMoved).not.toHaveBeenCalled()
  })
})

describe('Note', () => {
  const editorOf = (): EditorView => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  const shown = (): string[] => [...host.querySelectorAll('.cm-line')].map((line) => line.textContent ?? '')

  it('shows the note formatted and autosaves what is typed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      act(() =>
        root.render(<Note path="Bio/Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={vi.fn()} />)
      )
      await settle()
      expect(shown()).toEqual(['Neurons', '', 'They fire.'])
      const editor = editorOf()
      act(() => {
        editor.dispatch({ changes: { from: editor.state.doc.length - 'fire**.'.length, to: editor.state.doc.length, insert: 'now**.' } })
      })
      await act(() => vi.advanceTimersByTimeAsync(700))
      await settle()
      expect(files.get('Bio/Neuroscience/Lectures/Week 1.md')).toBe('# Neurons\n\nThey **now**.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the note a [[link]] names', async () => {
    files.set('Bio/Inbox.md', 'See [[synapses]] and [[Nowhere]]')
    const onOpenNote = vi.fn()
    const notify = vi.fn()
    act(() => {
      root.render(<Note path="Bio/Inbox.md" name="Inbox" notify={notify} onOpenNote={onOpenNote} />)
    })
    await settle()
    const links = host.querySelectorAll('[data-note]')
    act(() => { links[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Neuroscience/Synapses.md')
  })

  it('makes the note a [[link]] names when there is none yet, beside the open note', async () => {
    files.set('Bio/Spanish/Verbs.md', 'See [[Irregular verbs]]')
    const onOpenNote = vi.fn()
    act(() => {
      root.render(<Note path="Bio/Spanish/Verbs.md" name="Verbs" notify={vi.fn()} onOpenNote={onOpenNote} />)
    })
    await settle()
    act(() => { host.querySelector('[data-note]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
    await settle()
    expect(files.get('Bio/Spanish/Irregular verbs.md')).toBe('')
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Spanish/Irregular verbs.md')
  })

  it('lists the notes that link here and opens one', async () => {
    files.set('Bio/Inbox.md', 'Read [[Week 1]] again')
    const onOpenNote = vi.fn()
    act(() => {
      root.render(<Note path="Bio/Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={onOpenNote} />)
    })
    await settle()
    const link = host.querySelector<HTMLButtonElement>('[aria-label="Linked from"] button')!
    expect(link.textContent).toBe('InboxRead [[Week 1]] again')
    act(() => link.click())
    expect(onOpenNote).toHaveBeenCalledWith('Bio/Inbox.md')
  })

  it('counts the words and says when the note is saved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      act(() => {
        root.render(<Note path="Bio/Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={vi.fn()} />)
      })
      await settle()
      const status = (): string => host.querySelector('[role="status"]')!.textContent
      expect(status()).toBe('3 words · Saved')
      const editor = editorOf()
      act(() => editor.dispatch({ changes: { from: editor.state.doc.length, insert: ' Fast' } }))
      expect(status()).toBe('4 words · Saving…')
      await act(() => vi.advanceTimersByTimeAsync(700))
      await settle()
      expect(status()).toBe('4 words · Saved')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps what was just typed when another note is renamed, and follows the new name', async () => {
    files.set('Bio/Inbox.md', 'About [[Synapses]].')
    act(() => {
      root.render(
        <>
          <Tree activeNote="Bio/Inbox.md" />
          <Note path="Bio/Inbox.md" name="Inbox" notify={vi.fn()} onOpenNote={vi.fn()} />
        </>
      )
    })
    await settle()
    const editor = editorOf()
    act(() => editor.dispatch({ changes: { from: editor.state.doc.length, insert: ' Typed.' } }))
    act(() => { row('Neuroscience').click() })
    act(() => {
      row('Synapses').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
    act(() => { [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Rename…')!.click() })
    const input = host.querySelector<HTMLInputElement>('[role="treeitem"] input')!
    act(() => { typeInto(input, 'Junctions') })
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    await settle()
    await settle()
    expect(files.get('Bio/Inbox.md')).toBe('About [[Junctions]]. Typed.')
    expect(editorOf().state.doc.toString()).toBe('About [[Junctions]]. Typed.')
  })

  it('renames the note from its title, in the tree too, and keeps the word count out of the scrolling page', async () => {
    files.set('Bio/Inbox.md', 'See [[Synapses]]')
    const onRenamed = vi.fn()
    act(() => {
      root.render(
        <div className="content">
          <Tree />
          <main><Note path="Bio/Neuroscience/Synapses.md" name="Synapses" notify={vi.fn()} onOpenNote={vi.fn()} onRenamed={onRenamed} /></main>
        </div>
      )
    })
    await settle()
    expect(host.querySelector('[role="status"]')!.parentElement!.className).toBe('content')
    const title = host.querySelector<HTMLInputElement>('[aria-label="Note name"]')!
    expect(title.value).toBe('Synapses')
    act(() => { typeInto(title, 'Junctions') })
    act(() => { title.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    await settle()
    expect(onRenamed).toHaveBeenCalledWith('Bio/Neuroscience/Synapses.md', 'Bio/Neuroscience/Junctions.md')
    expect(files.get('Bio/Inbox.md')).toBe('See [[Junctions]]')
    act(() => { row('Neuroscience').click() })
    expect(rows()).toContain('Junctions')
  })

  it('keeps a pasted image beside the note and shows it', async () => {
    setMediaBase('http://media')
    act(() => {
      root.render(<Note path="Bio/Spanish/Verbs.md" name="Verbs" notify={vi.fn()} onOpenNote={vi.fn()} />)
    })
    await settle()
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(paste, { clipboardData: { files: [new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })], getData: () => '' } })
    act(() => { editorOf().contentDOM.dispatchEvent(paste) })
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(editorOf().state.doc.toString()).toBe('![](attachments/pasted.png)\n')
    act(() => editorOf().contentDOM.blur())
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(host.querySelector('img[alt]')?.getAttribute('src')).toBe('http://media/notes/Bio/Spanish/attachments/pasted.png')
  })

  it('focuses an empty note to start writing', async () => {
    act(() => {
      root.render(<Note path="Bio/Inbox.md" name="Inbox" notify={vi.fn()} onOpenNote={vi.fn()} />)
    })
    await settle()
    expect(document.activeElement).toBe(editorOf().contentDOM)
  })
})
