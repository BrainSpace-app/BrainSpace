// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMediaBase, type BrainSpaceApi } from '../../../shared/api'
import { allNotes, isWithin, linkedNote, linkTargets, movedPath, NOTE_EXTENSION, noteName, parentPath, relink, type NoteEntry } from '../../../shared/notes'
import { Note } from '../views/Note'
import { ignoreSelectionChange } from './codeMirrorTesting'
import { NotesTree } from './NotesTree'

ignoreSelectionChange()

// The notes tree and a note's page against a notes folder kept in memory (main/notes.ts has the disk's tests).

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
    ...[...files.keys()].filter(inside).map((path): NoteEntry => ({ kind: 'note', path, name: noteName(path.split('/').at(-1)!) })).sort(byName)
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

beforeEach(() => {
  folders = new Set(['Neuroscience', 'Neuroscience/Lectures', 'Spanish'])
  files = new Map([
    ['Neuroscience/Synapses.md', ''],
    ['Neuroscience/Lectures/Week 1.md', '# Neurons\n\nThey **fire**.'],
    ['Spanish/Verbs.md', ''],
    ['Spanish/Nouns.md', ''],
    ['Inbox.md', '']
  ])
  const api: Partial<BrainSpaceApi> = {
    noteTree: () => Promise.resolve(tree('')),
    readNote: (path) => Promise.resolve(files.get(path)!),
    noteDates: () => Promise.resolve({ created: Date.UTC(2026, 10, 12, 9), modified: Date.UTC(2026, 10, 20, 14) }),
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

const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const rows = (): string[] =>
  [...host.querySelectorAll('.tree-row')].map((row) => row.textContent.trim())

const row = (name: string): HTMLElement =>
  [...host.querySelectorAll<HTMLElement>('.tree-row')].find((r) => r.querySelector('.tree-name')?.textContent === name)!

const typeInto = (input: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
  // past React's own value tracking, as typing does
  Reflect.set(Object.getPrototypeOf(input) as object, 'value', value, input)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function showTree(activePath: string | null = null, onOpen = vi.fn(), onMoved = vi.fn()) {
  act(() =>
    root.render(<NotesTree activePath={activePath} onOpen={onOpen} onMoved={onMoved} notify={vi.fn()} />)
  )
  await settle()
  return { onOpen, onMoved }
}

describe('NotesTree', () => {
  it('shows folders first with their note counts while closed, then notes', async () => {
    await showTree()
    expect(rows()).toEqual(['Neuroscience2', 'Spanish2', 'Inbox'])
  })

  it('opens a folder on click and shows what is inside, indented', async () => {
    await showTree()
    act(() => {
      row('Neuroscience').click()
    })
    expect(rows()).toEqual(['Neuroscience', 'Lectures1', 'Synapses', 'Spanish2', 'Inbox'])
    expect(row('Synapses').style.paddingLeft).toBe('20px')
  })

  it('opens the folders around the open note and marks it', async () => {
    await showTree('Neuroscience/Lectures/Week 1.md')
    expect(rows()).toEqual(['Neuroscience', 'Lectures', 'Week 1', 'Synapses', 'Spanish2', 'Inbox'])
    expect(row('Week 1').className).toContain('active')
  })

  it('creates a note in a folder as a .md file and opens it', async () => {
    const { onOpen } = await showTree()
    act(() => {
      host.querySelector<HTMLButtonElement>('[title="New note in “Spanish”"]')!.click()
    })
    const input = host.querySelector<HTMLInputElement>('.tree-new input')!
    act(() => {
      typeInto(input, 'Adjectives')
    })
    act(() => {
      input.form!.requestSubmit()
    })
    await settle()
    expect(onOpen).toHaveBeenCalledWith('Spanish/Adjectives.md')
    expect(files.get('Spanish/Adjectives.md')).toBe('')
    expect(rows()).toContain('Adjectives')
  })

  it('creates a top-level folder from the header', async () => {
    await showTree()
    act(() => {
      host.querySelector<HTMLButtonElement>('[title="New folder"]')!.click()
    })
    const input = host.querySelector<HTMLInputElement>('.tree-new input')!
    act(() => {
      typeInto(input, 'Chemistry')
    })
    act(() => {
      input.form!.requestSubmit()
    })
    await settle()
    expect(rows()).toEqual(['Chemistry', 'Neuroscience2', 'Spanish2', 'Inbox'])
  })

  it('renames a folder once and reports where it went', async () => {
    const { onMoved } = await showTree()
    act(() => {
      row('Spanish').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
    const rename = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Rename…')!
    act(() => {
      rename.click()
    })
    const input = row('Spanish')?.querySelector('input') ?? host.querySelector<HTMLInputElement>('.tree-row input')!
    act(() => {
      typeInto(input, 'Español')
    })
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await settle()
    expect(onMoved).toHaveBeenCalledTimes(1)
    expect(onMoved).toHaveBeenCalledWith('Spanish', 'Español')
    expect(tree('').map((e) => e.name)).toEqual(['Español', 'Neuroscience', 'Inbox'])
  })

  const drag = (element: Element, type: string): void => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { dataTransfer: { setData: vi.fn(), effectAllowed: '', dropEffect: '' } })
    act(() => { element.dispatchEvent(event) })
  }

  it('moves a note into the folder it is dropped on, and back to the top level on “Notes”', async () => {
    const { onMoved } = await showTree()
    drag(row('Inbox'), 'dragstart')
    drag(row('Spanish'), 'dragover')
    expect(row('Spanish').className).toContain('drop-into')
    drag(row('Spanish'), 'drop')
    await settle()
    expect(onMoved).toHaveBeenCalledWith('Inbox.md', 'Spanish/Inbox.md')
    expect(rows()).toEqual(['Neuroscience2', 'Spanish', 'Inbox', 'Nouns', 'Verbs'])

    drag(row('Verbs'), 'dragstart')
    drag(host.querySelector('.tree-label')!, 'dragover')
    drag(host.querySelector('.tree-label')!, 'drop')
    await settle()
    expect([...files.keys()]).toContain('Verbs.md')
  })

  it('does not take a folder into itself', async () => {
    const { onMoved } = await showTree('Neuroscience/Lectures/Week 1.md')
    drag(row('Neuroscience'), 'dragstart')
    drag(row('Lectures'), 'dragover')
    drag(row('Lectures'), 'drop')
    await settle()
    expect(onMoved).not.toHaveBeenCalled()
  })
})

describe('Note', () => {
  const editorOf = (): EditorView => EditorView.findFromDOM(host.querySelector('.cm-editor')!)!
  const shown = (): string[] => [...host.querySelectorAll('.cm-line')].map((line) => line.textContent ?? '')

  it('shows the note formatted and autosaves what is typed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      act(() =>
        root.render(<Note path="Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={vi.fn()} />)
      )
      await settle()
      expect(shown()).toEqual(['Neurons', '', 'They fire.'])
      expect(host.textContent).toMatch(/Created .*2026 · Last changed .*2026/)
      const editor = editorOf()
      act(() => {
        editor.dispatch({ changes: { from: editor.state.doc.length - 'fire**.'.length, to: editor.state.doc.length, insert: 'now**.' } })
      })
      await act(() => vi.advanceTimersByTimeAsync(700))
      await settle()
      expect(files.get('Neuroscience/Lectures/Week 1.md')).toBe('# Neurons\n\nThey **now**.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the note a [[link]] names', async () => {
    files.set('Inbox.md', 'See [[synapses]] and [[Nowhere]]')
    const onOpenNote = vi.fn()
    const notify = vi.fn()
    act(() => {
      root.render(<Note path="Inbox.md" name="Inbox" notify={notify} onOpenNote={onOpenNote} />)
    })
    await settle()
    const links = host.querySelectorAll('[data-note]')
    act(() => { links[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
    expect(onOpenNote).toHaveBeenCalledWith('Neuroscience/Synapses.md')
  })

  it('makes the note a [[link]] names when there is none yet, beside the open note', async () => {
    files.set('Spanish/Verbs.md', 'See [[Irregular verbs]]')
    const onOpenNote = vi.fn()
    act(() => {
      root.render(<Note path="Spanish/Verbs.md" name="Verbs" notify={vi.fn()} onOpenNote={onOpenNote} />)
    })
    await settle()
    act(() => { host.querySelector('[data-note]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })) })
    await settle()
    expect(files.get('Spanish/Irregular verbs.md')).toBe('')
    expect(onOpenNote).toHaveBeenCalledWith('Spanish/Irregular verbs.md')
  })

  it('lists the notes that link here and opens one', async () => {
    files.set('Inbox.md', 'Read [[Week 1]] again')
    const onOpenNote = vi.fn()
    act(() => {
      root.render(<Note path="Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={onOpenNote} />)
    })
    await settle()
    const link = host.querySelector<HTMLButtonElement>('[aria-label="Linked from"] button')!
    expect(link.textContent).toBe('InboxRead [[Week 1]] again')
    act(() => link.click())
    expect(onOpenNote).toHaveBeenCalledWith('Inbox.md')
  })

  it('counts the words and says when the note is saved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      act(() => {
        root.render(<Note path="Neuroscience/Lectures/Week 1.md" name="Week 1" notify={vi.fn()} onOpenNote={vi.fn()} />)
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
    files.set('Inbox.md', 'About [[Synapses]].')
    act(() => {
      root.render(
        <>
          <NotesTree activePath="Inbox.md" onOpen={vi.fn()} onMoved={vi.fn()} notify={vi.fn()} />
          <Note path="Inbox.md" name="Inbox" notify={vi.fn()} onOpenNote={vi.fn()} />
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
    const input = host.querySelector<HTMLInputElement>('.tree-row input')!
    act(() => { typeInto(input, 'Junctions') })
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    await settle()
    await settle()
    expect(files.get('Inbox.md')).toBe('About [[Junctions]]. Typed.')
    expect(editorOf().state.doc.toString()).toBe('About [[Junctions]]. Typed.')
  })

  it('renames the note from its title, in the tree too, and keeps the word count out of the scrolling page', async () => {
    files.set('Inbox.md', 'See [[Synapses]]')
    const onRenamed = vi.fn()
    act(() => {
      root.render(
        <div className="content">
          <NotesTree activePath={null} onOpen={vi.fn()} onMoved={vi.fn()} notify={vi.fn()} />
          <main><Note path="Neuroscience/Synapses.md" name="Synapses" notify={vi.fn()} onOpenNote={vi.fn()} onRenamed={onRenamed} /></main>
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
    expect(onRenamed).toHaveBeenCalledWith('Neuroscience/Synapses.md', 'Neuroscience/Junctions.md')
    expect(files.get('Inbox.md')).toBe('See [[Junctions]]')
    act(() => { row('Neuroscience').click() })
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
    act(() => { editorOf().contentDOM.dispatchEvent(paste) })
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(editorOf().state.doc.toString()).toBe('![](attachments/pasted.png)\n')
    act(() => editorOf().contentDOM.blur())
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
    expect(host.querySelector('img[alt]')?.getAttribute('src')).toBe('http://media/notes/Spanish/attachments/pasted.png')
  })

  it('focuses an empty note to start writing', async () => {
    act(() => {
      root.render(<Note path="Inbox.md" name="Inbox" notify={vi.fn()} onOpenNote={vi.fn()} />)
    })
    await settle()
    expect(document.activeElement).toBe(editorOf().contentDOM)
  })
})
