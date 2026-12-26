// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMediaBase, type BrainSpaceApi, type DeckInfo } from '../../../shared/api'
import { allNotes, isWithin, linkedNote, linkTargets, movedPath, NOTE_EXTENSION, noteName, parentPath, relink, type NoteEntry } from '../../../shared/notes'
import { CARRY_TYPE } from '../dragItem'
import { loadSettings } from '../settings'
import { Note } from '../views/Note'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { SharedSpacesContext, type Leaving } from '../sharedSpaces'
import type { Notify } from '../util'
import { ContentTree } from './ContentTree'

ignoreSelectionChange()

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let files: Map<string, string>
let otherFiles: Map<string, string>
let folders: Set<string>
let decks: DeckInfo[]
let moves: [number, number | null][]
let root: Root
let host: HTMLElement

const makeDeck = (id: number, name: string, parentId: number | null = null, folderPath: string | null = null): DeckInfo => ({
  id,
  name,
  parentId,
  folderPath,
  path: name,
  depth: parentId === null ? 0 : 1,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review: 0 },
  total: 0
})

function tree(folder: string): NoteEntry[] {
  const inside = (path: string): boolean => parentPath(path) === folder
  const byName = (a: NoteEntry, b: NoteEntry): number => a.name.localeCompare(b.name, undefined, { numeric: true })
  return [
    ...[...folders].filter(inside).map((path): NoteEntry => ({ kind: 'folder', path, name: path.split('/').at(-1)!, children: tree(path) })).sort(byName),
    ...[...files.keys()].filter(inside).map((path): NoteEntry => ({ kind: 'note', path, name: noteName(path.split('/').at(-1)!) })).sort(byName)
  ]
}

const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)

function relocate(from: string, to: string): string {
  const before = allNotes(tree(''))
  files = new Map([...files].map(([p, text]) => [movedPath(p, from, to), relink(text, before, (path) => movedPath(path, from, to))]))
  otherFiles = new Map([...otherFiles].map(([p, data]) => [movedPath(p, from, to), data]))
  folders = new Set([...folders].map((p) => movedPath(p, from, to)))
  decks = decks.map((d) => (d.folderPath && isWithin(d.folderPath, from) ? { ...d, folderPath: movedPath(d.folderPath, from, to) } : d))
  return to
}

beforeEach(async () => {
  folders = new Set(['Neuroscience', 'Neuroscience/Lectures', 'Spanish'])
  files = new Map([
    ['Neuroscience/Synapses.md', ''],
    ['Neuroscience/Lectures/Week 1.md', '# Neurons\n\nThey **fire**.'],
    ['Spanish/Verbs.md', ''],
    ['Spanish/Nouns.md', ''],
    ['Inbox.md', '']
  ])
  otherFiles = new Map()
  decks = [makeDeck(1, 'Cells'), makeDeck(2, 'Mitosis', 1), makeDeck(3, 'Organs', 1)]
  moves = []
  let nextId = 4
  const api: Partial<BrainSpaceApi> = {
    noteTree: () => Promise.resolve(tree('')),
    notesFolder: () => Promise.resolve('/Notes'),
    noteFiles: () =>
      Promise.resolve([...otherFiles.keys()].map((path) => ({ path, name: path.split('/').at(-1)!, bytes: 10 }))),
    noteFileIcons: () => Promise.resolve({}),
    openNoteFile: vi.fn(() => Promise.resolve()),
    saveNoteFile: async (folder, name, file) => {
      const path = join(folder, name)
      ;(name.toLowerCase().endsWith(NOTE_EXTENSION) ? files : otherFiles).set(path, await file.text())
      return path
    },
    readNote: (path) => Promise.resolve(files.get(path)!),
    noteDates: () => Promise.resolve({ created: Date.UTC(2026, 10, 12, 9), modified: Date.UTC(2026, 10, 20, 14) }),
    writeNote: (path, text) => {
      files.set(path, text)
      return Promise.resolve(text)
    },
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
      return Promise.resolve(
        notes.flatMap((note) => {
          const line = files.get(note.path)!.split('\n').find((l) => linkTargets(l).some((target) => linkedNote(notes, target)?.path === path))
          return line === undefined || note.path === path ? [] : [{ path: note.path, name: note.name, line }]
        })
      )
    },
    saveNoteImage: (_path, mediaType) => Promise.resolve(`attachments/pasted.${mediaType.split('/')[1]}`),
    deleteNote: (path) => {
      for (const p of [...files.keys()]) if (isWithin(p, path)) files.delete(p)
      for (const p of [...folders]) if (isWithin(p, path)) folders.delete(p)
      decks = decks.map((d) => (d.folderPath && isWithin(d.folderPath, path) ? { ...d, folderPath: null } : d))
      return Promise.resolve(null)
    },
    createDeck: (name, parentId) => {
      const made = makeDeck(nextId++, name, parentId)
      decks = [...decks, made]
      return Promise.resolve(made)
    },
    moveDeck: (id, parentId) => {
      moves.push([id, parentId])
      decks = decks.map((d) => (d.id === id ? { ...d, parentId, folderPath: null } : d))
      return Promise.resolve()
    },
    moveDeckToFolder: (id, folder) => {
      moves.push([id, null])
      decks = decks.map((d) => (d.id === id ? { ...d, parentId: null, folderPath: folder } : d))
      return Promise.resolve()
    },
    settings: () => Promise.resolve({}),
    setSetting: () => Promise.resolve(),
    pdfList: () =>
      Promise.resolve([...otherFiles.keys()].filter((path) => path.endsWith('.pdf')).map((path) => ({ kind: 'pdf' as const, path, name: noteName(path.split('/').at(-1)!).replace(/\.pdf$/, '') })))
  }
  window.api = api as BrainSpaceApi
  await loadSettings()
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

const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const treeRows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')]
const rows = (): string[] => treeRows().map((r) => r.querySelector('span[class*="name"]')?.textContent ?? r.textContent.trim())
const row = (name: string): HTMLElement =>
  treeRows().find((r) => r.querySelector('span[class*="name"]')?.textContent === name)!
const contents = (): HTMLElement =>
  [...host.querySelectorAll<HTMLElement>('div')].find((el) => el.firstElementChild?.textContent === 'Contents')!

const typeInto = (input: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  Reflect.set(Object.getPrototypeOf(input) as object, 'value', value, input)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const key = (target: Element, k: string, how: KeyboardEventInit = {}): void => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...how }))
  })
}

const drag = (
  target: Element,
  type: 'dragstart' | 'dragover' | 'drop',
  extra: Partial<{ types: string[]; files: File[]; data: Record<string, string> }> = {}
): void => {
  const store: Record<string, string> = { ...(extra.data ?? {}) }
  const event = new Event(type, { bubbles: true, cancelable: true })
  const filesList = extra.files ?? []
  Object.assign(event, {
    dataTransfer: {
      effectAllowed: '',
      dropEffect: '',
      types: extra.types ?? (filesList.length ? ['Files'] : Object.keys(store)),
      files: filesList,
      items: filesList.map((file) => ({ kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => null })),
      setData: (k: string, v: string) => {
        store[k] = v
      },
      getData: (k: string) => store[k] ?? ''
    }
  })
  act(() => {
    target.dispatchEvent(event)
  })
}

async function showTree(
  opts: {
    activeDeckId?: number | null
    activeNote?: string | null
    activeFolder?: string | null
    newDeckRequest?: number
    newNoteRequest?: number
    newFolderRequest?: number
    onOpenFolder?: (path: string) => void
    spaceFolders?: ReadonlySet<string>
    onGraphFolder?: (path: string, ids: number[]) => void
    onImported?: (result: unknown) => void
    onPrintFolder?: (folder: { path: string; name: string; decks: DeckInfo[] }) => void
    sharedPath?: string
    onShareSpace?: (path: string) => void
    mayRemove?: () => boolean
    mayLeave?: (move: Leaving) => Promise<boolean>
    notify?: Notify
  } = {}
) {
  const onOpenDeck = vi.fn()
  const onOpenNote = vi.fn()
  const onNoteMoved = vi.fn()
  const render = (): void => {
    act(() => {
      root.render(
        <SharedSpacesContext.Provider
          value={{
            spaces: opts.sharedPath ? [{ doc: 's-00000000', path: opts.sharedPath, role: 'write', owner: 'ada', members: [] }] : [],
            dialog: null,
            watch: () => () => {}, share: opts.onShareSpace ?? (() => {}),
            join: () => {},
            close: () => {},
            leaving: null,
            mayLeave: opts.mayLeave ?? (() => Promise.resolve(true)),
            mayRemove: opts.mayRemove ?? (() => true)
          }}
        >
        <ContentTree
          decks={decks}
          activeDeckId={opts.activeDeckId ?? null}
          activeNote={opts.activeNote ?? null}
          activeFolder={opts.activeFolder ?? null}
          onOpenDeck={onOpenDeck}
          onOpenNote={onOpenNote}
          onNoteMoved={onNoteMoved}
          onDeleteDeck={vi.fn()}
          onForgetDeck={vi.fn()}
          onPrintDeck={vi.fn()}
          onShareDeck={vi.fn()}
          reload={() => {
            render()
            return Promise.resolve()
          }}
          notify={opts.notify ?? vi.fn()}
          newDeckRequest={opts.newDeckRequest ?? 0}
          newNoteRequest={opts.newNoteRequest ?? 0}
          newFolderRequest={opts.newFolderRequest ?? 0}
          onOpenFolder={opts.onOpenFolder}
          spaceFolders={opts.spaceFolders}
          onGraphFolder={opts.onGraphFolder}
          onImported={opts.onImported}
          onPrintFolder={opts.onPrintFolder}
        />
        </SharedSpacesContext.Provider>
      )
    })
  }
  render()
  await settle()
  return { onOpenDeck, onOpenNote, onNoteMoved, rerender: render }
}

async function addToFolder(folder: string, item: string): Promise<void> {
  key(host.querySelector(`[aria-label='Add to “${folder}”']`)!, 'Enter')
  await settle()
  const options = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  expect(options.map((option) => option.textContent)).toEqual(['New deck', 'New note', 'New folder'])
  act(() => options.find((option) => option.textContent === item)!.click())
  await settle()
  expect(document.activeElement).toBe(host.querySelector('form input'))
}

async function submitName(name: string): Promise<void> {
  const input = host.querySelector<HTMLInputElement>('form input')!
  act(() => typeInto(input, name))
  act(() => {
    input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await settle()
}

describe('ContentTree', () => {
  it('unfolds, marks and scrolls to the folder that is open, and lets its parent be folded again', async () => {
    const scrolled: (string | null)[] = []
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this.getAttribute('data-key'))
    })
    await showTree({ activeFolder: 'Neuroscience/Lectures', spaceFolders: new Set(['Neuroscience/Lectures']) })
    expect(row('Lectures').className).toContain('active')
    expect(scrolled).toEqual(['note:Neuroscience/Lectures'])
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Collapse Neuroscience"]')!.click())
    await settle()
    expect(rows()).not.toContain('Lectures')
    scroll.mockRestore()
  })

  it('has the card graph of an open space that has decks', async () => {
    decks = decks.map((d) => (d.id === 1 ? { ...d, folderPath: 'Neuroscience' } : d))
    const onGraphFolder = vi.fn()
    await showTree({ onGraphFolder, spaceFolders: new Set(['Neuroscience']) })
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Expand Neuroscience"]')!.click())
    act(() => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === ' Card graph' || b.textContent?.trim() === 'Card graph')!.click())
    expect(onGraphFolder).toHaveBeenCalledWith('Neuroscience', [1])
  })

  it('prints the decks of a folder or a space, and has no print for a folder without decks', async () => {
    decks = decks.map((d) => (d.id === 1 ? { ...d, folderPath: 'Neuroscience/Lectures' } : d))
    const onPrintFolder = vi.fn()
    await showTree({ onPrintFolder, spaceFolders: new Set(['Neuroscience']) })
    const menuOf = (name: string): string[] => {
      act(() => {
        row(name).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
      })
      return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((b) => b.textContent ?? '')
    }
    expect(menuOf('Spanish')).not.toContain('Print as PDF…')
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(menuOf('Neuroscience')).toContain('Print as PDF…')
    act(() => {
      ;[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === 'Print as PDF…')!.click()
    })
    expect(onPrintFolder).toHaveBeenCalledWith({ path: 'Neuroscience', name: 'Neuroscience', decks: [expect.objectContaining({ id: 1, name: 'Cells' })] })
  })

  it('renames a space from its menu, and tells the app where it went', async () => {
    const { onNoteMoved } = await showTree({ spaceFolders: new Set(['Neuroscience']) })
    act(() => {
      row('Neuroscience').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
    act(() => {
      ;[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === 'Rename…')!.click()
    })
    const input = host.querySelector<HTMLInputElement>('[aria-label="New name"]')!
    act(() => typeInto(input, 'Brain'))
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(onNoteMoved).toHaveBeenCalledWith('Neuroscience', 'Brain')
  })

  it('frames an open space with what is in it, and opens its page on a click', async () => {
    const onOpenFolder = vi.fn()
    await showTree({ onOpenFolder, spaceFolders: new Set(['Neuroscience']) })
    act(() => row('Neuroscience').click())
    expect(onOpenFolder).toHaveBeenCalledWith('Neuroscience')
    expect(row('Neuroscience').getAttribute('aria-expanded')).toBe('false')
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Expand Neuroscience"]')!.click())
    const framed = [...host.querySelectorAll('[class*="inSpace"] > [role="treeitem"]')].map((r) => r.textContent)
    expect(framed.length).toBeGreaterThan(1)
    expect(framed[0]).toContain('Neuroscience')
    expect(row('Spanish').parentElement!.className).not.toContain('inSpace')
  })

  it('opens the page of a folder, and still expands it, when its row is clicked', async () => {
    const onOpenFolder = vi.fn()
    await showTree({ onOpenFolder })
    expect(row('Spanish').getAttribute('aria-expanded')).toBe('false')
    act(() => row('Spanish').click())
    expect(onOpenFolder).toHaveBeenCalledWith('Spanish')
    expect(row('Spanish').getAttribute('aria-expanded')).toBe('true')
  })

  it.each(['newDeckRequest', 'newNoteRequest', 'newFolderRequest'] as const)('opens a name field at the top when %s goes up', async (request) => {
    const opts: { newDeckRequest?: number; newNoteRequest?: number; newFolderRequest?: number } = { [request]: 0 }
    const { rerender } = await showTree(opts)
    expect(host.querySelector('form input')).toBeNull()
    opts[request] = 1
    rerender()
    await settle()
    expect(host.querySelector('form input')).not.toBeNull()
  })

  it('shows unfiled decks, folders and notes in one tree', async () => {
    await showTree()
    expect(rows()).toEqual(['Cells', 'Neuroscience', 'Spanish', 'Inbox'])
    expect(treeRows().map((r) => r.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false', null])
  })

  it('moves a deck into a shared folder and back using the organize menu', async () => {
    const menuItems = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    const pick = (label: string): void => act(() => menuItems().find((b) => b.textContent === label)!.click())
    await showTree()
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Organize Cells"]')!.click())
    expect(menuItems().map((b) => b.textContent)).toEqual(['Open', 'Move to…', 'Share…', 'Print as PDF…', 'Forget & relearn…', 'Delete…'])
    pick('Move to…')
    expect(menuItems().map((b) => b.textContent)).toEqual(['Neuroscience', 'Neuroscience/Lectures', 'Spanish'])
    pick('Neuroscience')
    await settle()
    expect(decks.find((d) => d.id === 1)?.folderPath).toBe('Neuroscience')
    expect(row('Cells').getAttribute('aria-level')).toBe('2')
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Organize Cells"]')!.click())
    pick('Move to…')
    pick('Contents')
    await settle()
    expect(row('Cells').getAttribute('aria-level')).toBe('1')
  })

  it('creates a deck inside a folder from its plus menu', async () => {
    const { onOpenDeck, onOpenNote } = await showTree()
    await addToFolder('Spanish', 'New deck')
    expect(row('Spanish').getAttribute('aria-expanded')).toBe('true')
    expect(onOpenDeck).not.toHaveBeenCalled()
    expect(onOpenNote).not.toHaveBeenCalled()
    await submitName('Grammar')
    expect(decks.at(-1)).toMatchObject({ name: 'Grammar', parentId: null, folderPath: 'Spanish' })
    expect(onOpenDeck).toHaveBeenCalledWith(4)
  })

  it('expands the shared folders around an active subdeck', async () => {
    decks = decks.map((d) => (d.id === 1 ? { ...d, folderPath: 'Neuroscience/Lectures' } : d))
    await showTree({ activeDeckId: 2 })
    expect(row('Mitosis').getAttribute('aria-level')).toBe('4')
    expect(row('Mitosis').getAttribute('aria-selected')).toBe('true')
  })

  it('scrolls to the open note once and again only when another note opens', async () => {
    const scrolled: (string | null)[] = []
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this.getAttribute('data-key'))
    })
    const opts = { activeNote: 'Neuroscience/Lectures/Week 1.md' }
    const { rerender } = await showTree(opts)
    expect(row('Week 1').getAttribute('aria-selected')).toBe('true')
    expect(scrolled).toEqual(['note:Neuroscience/Lectures/Week 1.md'])
    rerender()
    await settle()
    expect(scrolled).toHaveLength(1)
    opts.activeNote = 'Spanish/Verbs.md'
    rerender()
    await settle()
    expect(scrolled).toEqual(['note:Neuroscience/Lectures/Week 1.md', 'note:Spanish/Verbs.md'])
    scroll.mockRestore()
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

  it('imports a dropped deck file, space file or Anki package into the folder it lands on, instead of copying it', async () => {
    const result = { kind: 'space', name: 'Course', into: 'Spanish', folder: 'Spanish/Course', isSpace: true, deckIds: [], cards: 0, stayed: 0, undoToken: 4, skipped: [] }
    const importFileInto = vi.fn(() => Promise.resolve(result))
    Object.assign((window as unknown as { api: object }).api, { importFileInto })
    const onImported = vi.fn()
    await showTree({ onImported })
    const course = new File(['z'], 'Course.bsspace')
    drag(row('Spanish'), 'dragover', { files: [course] })
    drag(row('Spanish'), 'drop', { files: [course] })
    await vi.waitFor(() => expect(importFileInto).toHaveBeenCalledWith(course, 'Course.bsspace', 'Spanish'))
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(result))
    expect(otherFiles.has('Spanish/Course.bsspace')).toBe(false)
  })

  it('exports a folder and a space from their right-click menus, and imports into a folder', async () => {
    const exportFolder = vi.fn(() => Promise.resolve(null))
    const importIntoFolder = vi.fn(() => Promise.resolve(null))
    Object.assign((window as unknown as { api: object }).api, { exportFolder, importIntoFolder })
    await showTree({ spaceFolders: new Set(['Spanish']) })
    const choose = (label: string): void => act(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent === label)!.click())
    act(() => void row('Spanish').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })))
    choose('Export space (.bsspace)…')
    expect(exportFolder).toHaveBeenCalledWith('Spanish')
    act(() => void row('Spanish').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })))
    choose('Import into this space…')
    await settle()
    expect(importIntoFolder).toHaveBeenCalledWith('Spanish')
  })

  it('does not nest a deck dropped on another deck: there are no subdecks', async () => {
    decks = [...decks, makeDeck(4, 'Genetics')]
    await showTree()
    drag(row('Genetics'), 'dragstart')
    drag(row('Cells'), 'dragover')
    drag(row('Cells'), 'drop')
    await settle()
    expect(moves).toEqual([])
  })

  it('drops external files into a folder, onto a child item inside a folder, and into Contents', async () => {
    await showTree()
    const slides = new File(['hello'], 'Slides.pptx', { type: 'application/octet-stream' })
    drag(row('Spanish'), 'dragover', { files: [slides] })
    expect(row('Spanish').className).toContain('dropInto')
    drag(row('Spanish'), 'drop', { files: [slides] })
    await vi.waitFor(() => expect(otherFiles.has('Spanish/Slides.pptx')).toBe(true))
    await settle()
    expect(row('Spanish').getAttribute('aria-expanded')).toBe('true')
    expect(rows()).toContain('Slides.pptx')

    const note = new File(['# Plan'], 'Plan.md', { type: 'text/markdown' })
    drag(row('Verbs'), 'dragover', { files: [note] })
    expect(row('Spanish').className).toContain('dropInto')
    drag(row('Verbs'), 'drop', { files: [note] })
    await vi.waitFor(() => expect(files.has('Spanish/Plan.md')).toBe(true))
    await settle()
    expect(rows()).toContain('Plan')

    const topFile = new File(['top'], 'Syllabus.txt', { type: 'text/plain' })
    drag(contents(), 'dragover', { files: [topFile] })
    drag(contents(), 'drop', { files: [topFile] })
    await vi.waitFor(() => expect(otherFiles.has('Syllabus.txt')).toBe(true))
    await settle()
    expect(rows()).toContain('Syllabus.txt')
  })

  it('resolves drops onto a child item inside a folder to that parent folder, and onto a top-level item to root', async () => {
    await showTree()
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Expand Spanish"]')!.click())
    drag(row('Cells'), 'dragstart')
    drag(row('Verbs'), 'dragover')
    expect(row('Spanish').className).toContain('dropInto')
    drag(row('Verbs'), 'drop')
    await settle()
    expect(decks.find((d) => d.id === 1)?.folderPath).toBe('Spanish')

    drag(row('Cells'), 'dragstart')
    drag(row('Inbox'), 'dragover')
    drag(row('Inbox'), 'drop')
    await settle()
    expect(decks.find((d) => d.id === 1)?.folderPath).toBeNull()
  })

  it('accepts carried items dragged in from outside the tree (e.g. a Space)', async () => {
    await showTree()
    const payload = JSON.stringify({ kind: 'note', path: 'Inbox.md' })
    drag(row('Spanish'), 'dragover', { types: [CARRY_TYPE] })
    expect(row('Spanish').className).toContain('dropInto')
    drag(row('Spanish'), 'drop', { types: [CARRY_TYPE], data: { [CARRY_TYPE]: payload } })
    await settle()
    expect(files.has('Spanish/Inbox.md')).toBe(true)
    expect(files.has('Inbox.md')).toBe(false)
  })

  it('navigates and expands with keyboard arrows', async () => {
    await showTree()
    row('Cells').focus()
    key(row('Cells'), 'ArrowRight')
    expect(rows().slice(0, 3)).toEqual(['Cells', 'Mitosis', 'Organs'])
    key(row('Cells'), 'ArrowRight')
    expect(document.activeElement).toBe(row('Mitosis'))
    key(row('Mitosis'), 'ArrowLeft')
    expect(document.activeElement).toBe(row('Cells'))
    key(row('Cells'), 'ArrowLeft')
    expect(rows()).toEqual(['Cells', 'Neuroscience', 'Spanish', 'Inbox'])
  })
})

const editorOf = (): EditorView => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!

describe('Note integration with ContentTree', () => {
  it('keeps what was just typed when another note is renamed, and follows the new name', async () => {
    files.set('Inbox.md', 'About [[Synapses]].')
    act(() => {
      root.render(
        <>
          <ContentTree
            decks={decks}
            activeDeckId={null}
            activeNote="Inbox.md"
            onOpenDeck={vi.fn()}
            onOpenNote={vi.fn()}
            onNoteMoved={vi.fn()}
            onDeleteDeck={vi.fn()}
            onForgetDeck={vi.fn()}
            onPrintDeck={vi.fn()}
            onShareDeck={vi.fn()}
            reload={async () => {}}
            notify={vi.fn()}
            newDeckRequest={0}
          />
          <Note path="Inbox.md" name="Inbox" notify={vi.fn()} onOpenNote={vi.fn()} />
        </>
      )
    })
    await settle()
    const editor = editorOf()
    act(() => editor.dispatch({ changes: { from: editor.state.doc.length, insert: ' Typed.' } }))
    act(() => row('Neuroscience').click())
    act(() => {
      row('Synapses').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
    act(() => {
      ;[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === 'Rename…')!.click()
    })
    const input = host.querySelector<HTMLInputElement>('[aria-label="New name"]')!
    act(() => typeInto(input, 'Junctions'))
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    await settle()
    expect(files.get('Inbox.md')).toBe('About [[Junctions]]. Typed.')
    expect(editorOf().state.doc.toString()).toBe('About [[Junctions]]. Typed.')
  })

  it('renames the note from its title, in the tree too', async () => {
    files.set('Inbox.md', 'See [[Synapses]]')
    const onMoved = vi.fn()
    act(() => {
      root.render(
        <div className="content">
          <ContentTree
            decks={decks}
            activeDeckId={null}
            activeNote={null}
            onOpenDeck={vi.fn()}
            onOpenNote={vi.fn()}
            onNoteMoved={vi.fn()}
            onDeleteDeck={vi.fn()}
            onForgetDeck={vi.fn()}
            onPrintDeck={vi.fn()}
            onShareDeck={vi.fn()}
            reload={async () => {}}
            notify={vi.fn()}
            newDeckRequest={0}
          />
          <main>
            <Note path="Neuroscience/Synapses.md" name="Synapses" notify={vi.fn()} onOpenNote={vi.fn()} onMoved={onMoved} />
          </main>
        </div>
      )
    })
    await settle()
    expect(host.querySelector('[role="status"]')!.parentElement!.className).toBe('content')
    const title = host.querySelector<HTMLInputElement>('[aria-label="Note name"]')!
    expect(title.value).toBe('Synapses')
    act(() => typeInto(title, 'Junctions'))
    act(() => {
      title.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    await settle()
    expect(onMoved).toHaveBeenCalledWith('Neuroscience/Synapses.md', 'Neuroscience/Junctions.md')
    expect(files.get('Inbox.md')).toBe('See [[Junctions]]')
    act(() => row('Neuroscience').click())
    expect(rows()).toContain('Junctions')
  })

  it('keeps a pasted image beside the note and shows it', async () => {
    setMediaBase('http://media')
    act(() => {
      root.render(<Note path="Spanish/Verbs.md" name="Verbs" notify={vi.fn()} onOpenNote={vi.fn()} />)
    })
    await settle()
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(paste, { clipboardData: { files: [new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })], getData: () => '' } })
    act(() => {
      editorOf().contentDOM.dispatchEvent(paste)
    })
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(editorOf().state.doc.toString()).toBe('![](attachments/pasted.png)\n')
    act(() => editorOf().contentDOM.blur())
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(host.querySelector('img[alt]')?.getAttribute('src')).toBe('http://media/notes/Spanish/attachments/pasted.png')
  })

  it('shows when a note was created and last changed', async () => {
    act(() => {
      root.render(<Note path="Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={vi.fn()} />)
    })
    await settle()
    expect(host.textContent).toMatch(/Created .*2026 · Last changed .*2026/)
  })
})

it('renames a PDF from its right-click menu', async () => {
  otherFiles.set('Neuroscience/Lecture 1.pdf', '')
  const renameNote = vi.fn((path: string, name: string) => Promise.resolve(join(parentPath(path), `${name}.pdf`)))
  Object.assign(window.api, { renameNote })
  await showTree()
  act(() => row('Neuroscience').click())
  await settle()
  act(() => {
    row('Lecture 1').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
  })
  act(() => {
    ;[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === 'Rename…')!.click()
  })
  const input = host.querySelector<HTMLInputElement>('[aria-label="New name"]')!
  expect(input.value).toBe('Lecture 1')
  act(() => typeInto(input, 'Lecture 2'))
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  expect(renameNote).toHaveBeenCalledWith('Neuroscience/Lecture 1.pdf', 'Lecture 2')
})

describe('a shared space', () => {
  const menuOf = (name: string): void =>
    act(() => {
      row(name).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
  const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  const labels = (): (string | null)[] => items().map((item) => item.textContent)
  const pick = async (label: string): Promise<void> => {
    act(() => items().find((item) => item.textContent === label)!.click())
    await settle()
    await settle()
  }
  const open = { sharedPath: 'Neuroscience', activeNote: 'Neuroscience/Synapses.md', spaceFolders: new Set(['Neuroscience']) }

  it('is shared from its menu and marked in the tree', async () => {
    const onShareSpace = vi.fn()
    await import('./SharedSpaceMarks')
    await showTree({ ...open, onShareSpace })
    await settle()
    expect(row('Neuroscience').querySelector('[aria-label="Shared"]')).not.toBeNull()
    menuOf('Neuroscience')
    await pick('Share space…')
    expect(onShareSpace).toHaveBeenCalledWith('Neuroscience')
  })

  it('moves a note to “Only for me” and shares it again', async () => {
    await showTree(open)
    menuOf('Synapses')
    await pick('Only for me')
    expect(files.has('Neuroscience/Private/Synapses.md')).toBe(true)
    expect(rows()).toContain('Only for me')
    expect(row('Synapses').querySelector('[aria-label="Only for you"]')).not.toBeNull()
    menuOf('Synapses')
    await pick('Share with everyone here')
    expect(files.has('Neuroscience/Synapses.md')).toBe(true)
  })

  it('moves a deck to “Only for me”', async () => {
    decks = [...decks, makeDeck(9, 'Axons', null, 'Neuroscience')]
    await showTree(open)
    menuOf('Axons')
    await pick('Only for me')
    expect(decks.find((deck) => deck.id === 9)?.folderPath).toBe('Neuroscience/Private')
  })

  it('keeps the private folder from being renamed when it is a space', async () => {
    folders.add('Neuroscience/Private')
    await showTree({ ...open, spaceFolders: new Set(['Neuroscience', 'Neuroscience/Private']) })
    menuOf('Only for me')
    expect(labels()).toContain('Delete space…')
    expect(labels()).not.toContain('Rename…')
  })

  it('keeps the private folder from being renamed or moved, which would share it', async () => {
    folders.add('Neuroscience/Private')
    await showTree(open)
    menuOf('Only for me')
    expect(labels()).not.toContain('Rename…')
    expect(labels()).not.toContain('Move to…')
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    drag(row('Only for me'), 'dragstart')
    drag(row('Spanish'), 'drop')
    await settle()
    expect(folders.has('Neuroscience/Private')).toBe(true)
  })

  it('asks before a drag takes something out of “Only for me”, but not for the menu', async () => {
    folders.add('Neuroscience/Private')
    files.set('Neuroscience/Private/Diary.md', '')
    const mayLeave = vi.fn(() => Promise.resolve(false))
    await showTree({ ...open, activeNote: 'Neuroscience/Private/Diary.md', mayLeave })
    drag(row('Diary'), 'dragstart')
    drag(row('Neuroscience'), 'drop')
    await settle()
    expect(mayLeave).toHaveBeenCalledWith({ name: 'Diary', from: 'Neuroscience/Private/Diary.md', to: 'Neuroscience' })
    expect(files.has('Neuroscience/Private/Diary.md')).toBe(true)

    mayLeave.mockClear()
    menuOf('Diary')
    await pick('Share with everyone here')
    expect(mayLeave).not.toHaveBeenCalled()
    expect(files.has('Neuroscience/Diary.md')).toBe(true)
  })

  const choose = (name: string, how: MouseEventInit = { ctrlKey: true, metaKey: true }): void => act(() => void row(name).dispatchEvent(new MouseEvent('click', { bubbles: true, ...how })))
  const withThree = (): void => {
    decks = [...decks, makeDeck(9, 'Axons', null, 'Neuroscience')]
    files.set('Neuroscience/Plan.md', '')
  }

  it('moves several items to “Only for me” at once from the menu, and takes it back with one undo', async () => {
    withThree()
    const notify = vi.fn<Notify>()
    const { onOpenNote, onOpenDeck, onNoteMoved } = await showTree({ ...open, notify })
    for (const name of ['Axons', 'Plan', 'Synapses']) choose(name)
    expect(onOpenNote).not.toHaveBeenCalled()
    expect(onOpenDeck).not.toHaveBeenCalled()
    menuOf('Plan')
    expect(labels()).toEqual(['Keep 3 items only for me', 'Move 3 items to…', 'Clear selection'])
    await pick('Keep 3 items only for me')
    expect([...files.keys()]).toEqual(expect.arrayContaining(['Neuroscience/Private/Plan.md', 'Neuroscience/Private/Synapses.md']))
    expect(decks.find((deck) => deck.id === 9)?.folderPath).toBe('Neuroscience/Private')
    expect(onNoteMoved).toHaveBeenCalledWith('Neuroscience/Synapses.md', 'Neuroscience/Private/Synapses.md')
    const [message, , undo] = notify.mock.calls.at(-1)!
    expect(message).toBe('3 items are only for you now. The others no longer have them.')
    await act(() => undo!())
    expect([...files.keys()]).toEqual(expect.arrayContaining(['Neuroscience/Plan.md', 'Neuroscience/Synapses.md']))
    expect(decks.find((deck) => deck.id === 9)?.folderPath).toBe('Neuroscience')
  })

  it('drags several items out of “Only for me” after one question', async () => {
    folders.add('Neuroscience/Private')
    for (const name of ['Diary', 'Draft']) files.set(`Neuroscience/Private/${name}.md`, '')
    const mayLeave = vi.fn(() => Promise.resolve(false))
    await showTree({ ...open, activeNote: 'Neuroscience/Private/Diary.md', mayLeave })
    choose('Diary')
    choose('Draft', { shiftKey: true })
    drag(row('Draft'), 'dragstart')
    drag(row('Neuroscience'), 'drop')
    await settle()
    expect(mayLeave).toHaveBeenCalledExactlyOnceWith({ name: 'Diary', count: 2, from: 'Neuroscience/Private/Diary.md', to: 'Neuroscience' })
    expect(files.has('Neuroscience/Private/Diary.md')).toBe(true)
    mayLeave.mockResolvedValue(true)
    drag(row('Draft'), 'dragstart')
    drag(row('Neuroscience'), 'drop')
    await settle()
    await settle()
    expect([...files.keys()]).toEqual(expect.arrayContaining(['Neuroscience/Diary.md', 'Neuroscience/Draft.md']))
  })

  it('says what did not move, and can still take the rest back', async () => {
    withThree()
    const notify = vi.fn<Notify>()
    await showTree({ ...open, notify })
    const api = { ...window.api }
    window.api.moveNote = (path, folder) => (path.endsWith('Synapses.md') ? Promise.reject(new Error('It is open elsewhere')) : api.moveNote(path, folder))
    choose('Plan')
    choose('Synapses')
    menuOf('Plan')
    await pick('Keep 2 items only for me')
    expect(notify).toHaveBeenLastCalledWith('Moved only 1 item: It is open elsewhere', 'error', expect.any(Function))
  })

  it('selects with Shift and the arrows, and forgets the selection with Escape or a click', async () => {
    withThree()
    await showTree(open)
    const chosen = (): (string | null)[] => [...host.querySelectorAll('[role=treeitem][aria-selected=true]')].map((item) => item.getAttribute('data-key'))
    key(row('Plan'), 'ArrowDown', { shiftKey: true })
    expect(chosen()).toEqual(['note:Neuroscience/Plan.md', 'note:Neuroscience/Synapses.md'])
    key(row('Synapses'), 'Escape')
    expect(chosen()).toEqual(['note:Neuroscience/Synapses.md'])
    choose('Plan')
    choose('Plan', {})
    menuOf('Plan')
    expect(labels()).toContain('Only for me')
  })

  it('does not trash a folder that holds a shared space', async () => {
    await showTree({ sharedPath: 'Neuroscience/Lectures', activeNote: 'Neuroscience/Synapses.md', mayRemove: () => false })
    menuOf('Neuroscience')
    await pick('Move to Trash')
    expect(folders.has('Neuroscience')).toBe(true)
  })
})
