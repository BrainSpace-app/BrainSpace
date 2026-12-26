// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ImportedIntoFolder } from '../../shared/spaceFile'
import type { PluginHost } from '../../shared/pluginUi'
import type { Space } from '../../shared/spaces'
import { App } from './App'
import { keepUnsaved, nextSave, noteKey, takeUnsaved } from './noteSession'
import type { Sidebar } from './components/Sidebar'
import { registrationsFor, registry } from './plugins/registry'
import { loadSettings } from './settings'

type SidebarProps = ComponentProps<typeof Sidebar>
let sidebar: SidebarProps
vi.mock('./components/Sidebar', () => ({
  Sidebar: (props: SidebarProps) => {
    sidebar = props
    return null
  }
}))
vi.mock('./plugins/loader', async (original) => ({ ...(await original<object>()), startPluginLoader: () => {} }))
vi.mock('./views/Dashboard', () => ({ Dashboard: () => null }))
vi.mock('./views/SpacesPage', () => ({ SpacesPage: () => null }))
vi.mock('./views/Note', () => ({ Note: () => null }))

const space: Space = { color: 'sky', pattern: 'dots', groups: [] }
const result: ImportedIntoFolder = { kind: 'space', name: 'Course', into: '', folder: 'Course', isSpace: true, deckIds: [], cards: 0, stayed: 0, undoToken: 7, skipped: [] }

let stored: Record<string, unknown>
let root: Root
let host: HTMLElement
const undoChange = vi.fn(() => {
  stored = { ...stored, spaces: { Old: space } }
  return Promise.resolve({ relocated: 0 })
})
const deleteNote = vi.fn(() => Promise.resolve(1))

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  stored = { spaces: { Old: space } }
  const known: Record<string, unknown> = {
    settings: () => Promise.resolve(structuredClone(stored)),
    setSetting: (key: string, value: unknown) => {
      stored = { ...stored, [key]: value }
      return Promise.resolve()
    },
    decks: () => Promise.resolve([]),
    undoChange,
    deleteNote,
    getFolderRooms: () => Promise.resolve({}),
    notesFolder: () => Promise.resolve('/Notes')
  }
  // the rest of the app's calls: subscriptions give their unsubscribe function, requests give nothing
  window.api = new Proxy(known, {
    get: (target, name: string) => target[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve(null))
  }) as unknown as typeof window.api
  await loadSettings()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(() => Promise.resolve(root.render(<App />)))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const importSpace = async (): Promise<void> => {
  stored = { ...stored, spaces: { Old: space, Course: space } }
  await act(() => Promise.resolve(sidebar.onImported!(result)))
}

it('shows an imported space as a space at once, and keeps it when another space changes', async () => {
  await importSpace()
  expect([...sidebar.spaceFolders!]).toEqual(['Old', 'Course'])
  act(() => sidebar.onUnspace!('Old'))
  expect(Object.keys(stored.spaces as object)).toEqual(['Course'])
})

it('takes an imported space back with one undo and the folder, also from what the window shows', async () => {
  await importSpace()
  const undo = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!
  await act(() => Promise.resolve(undo.click()))
  expect(undoChange).toHaveBeenCalledExactlyOnceWith(7)
  expect(deleteNote).toHaveBeenCalledExactlyOnceWith('Course')
  expect([...sidebar.spaceFolders!]).toEqual(['Old'])
  expect(Object.keys(stored.spaces as object)).toEqual(['Old'])
})

it('starts the breadcrumbs of notes and of all spaces with a link to Home', async () => {
  const crumbs = (): (string | null)[] => [...host.querySelectorAll('.crumb')].map((c) => c.querySelector('button, [aria-current]')!.textContent)
  const homeLink = (): HTMLButtonElement | null => host.querySelector('.crumb:first-child button')
  expect(crumbs()).toEqual(['Home'])
  expect(homeLink()).toBeNull()

  await act(() => Promise.resolve(sidebar.onOpenNote('Old/Cells.md')))
  expect(crumbs()).toEqual(['Home', 'Old', 'Cells'])
  await act(() => Promise.resolve(sidebar.onSpaces!()))
  expect(crumbs()).toEqual(['Home', 'All spaces'])

  act(() => homeLink()!.click())
  expect(crumbs()).toEqual(['Home'])
})

it('keeps typing kept after a failed save with its note when a folder it is in is renamed', async () => {
  keepUnsaved(noteKey('/Notes', 'Biology/A.md'), { text: 'typed', base: 'before' }, nextSave())
  await act(() => Promise.resolve(sidebar.onNoteMoved('Biology', 'Bio')))
  expect(takeUnsaved(noteKey('/Notes', 'Bio/A.md'))).toEqual({ text: 'typed', base: 'before' })
})

it('leaves kept typing alone when its note is moved to the Trash', async () => {
  keepUnsaved(noteKey('/Notes', 'Trashed.md'), { text: 'typed', base: 'before' }, nextSave())
  await act(() => Promise.resolve(sidebar.onNoteMoved('Trashed.md', null)))
  expect(takeUnsaved(noteKey('/Notes', 'Trashed.md'))).toEqual({ text: 'typed', base: 'before' })
})

it('tells an open plug-in panel which page and space the user is in', async () => {
  act(() => registrationsFor('chat', ['panel'], registry).panel({ id: 'chat', title: 'Chat', icon: null, render: ({ host: app }) => <output>{JSON.stringify(app.view)}</output> }))
  const view = (): unknown => JSON.parse(host.querySelector('output')!.textContent)
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Open Chat"]')!.click())
  expect(view()).toEqual({ kind: 'deck', deckId: null, path: null, space: null, card: null })

  await act(() => Promise.resolve(sidebar.onOpenNote('Old/Cells.md')))
  expect(view()).toEqual({ kind: 'note', deckId: null, path: 'Old/Cells.md', space: 'Old', card: null })

  await act(() => Promise.resolve(sidebar.onOpenNote('Elsewhere.md')))
  expect(view()).toMatchObject({ kind: 'note', path: 'Elsewhere.md', space: null })
  act(() => registry.clear())
})

it('hides the button of the panel that an open plug-in page stands in for, and no other', async () => {
  act(() => {
    const register = registrationsFor('chat', ['panel', 'page'], registry)
    register.panel({ id: 'chat', title: 'Chat', icon: null, render: () => null })
    register.panel({ id: 'timer', title: 'Timer', icon: null, render: () => null })
    register.page({ id: 'chat', title: 'Chat', hidesPanel: 'chat', render: () => null })
  })
  const buttons = (): (string | null)[] => [...host.querySelectorAll('button[aria-pressed][aria-label^="Open "]')].map((b) => b.getAttribute('aria-label'))
  expect(buttons()).toEqual(['Open Chat', 'Open Timer'])

  await act(() => Promise.resolve(sidebar.onOpenPluginPage('chat', 'chat')))
  expect(buttons()).toEqual(['Open Timer'])

  await act(() => Promise.resolve(sidebar.onOpenNote('Old/Cells.md')))
  expect(buttons()).toEqual(['Open Chat', 'Open Timer'])
  act(() => registry.clear())
})

const openedPlaces = (): unknown => stored.spaceResume
const continueButton = (): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent.startsWith('Continue:'))

it('goes on from the space at the note opened last, and stops offering it once it is in the Trash', async () => {
  const note = { kind: 'note', path: 'Old/Week 1/Cells.md', name: 'Cells' }
  Object.assign(window.api, {
    noteTree: () => Promise.resolve([{ kind: 'folder', path: 'Old', name: 'Old', children: [{ kind: 'folder', path: 'Old/Week 1', name: 'Week 1', children: [note] }] }]),
    noteFiles: () => Promise.resolve([]),
    pdfList: () => Promise.resolve([]),
    getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null })
  })
  const settle = (change: () => void): Promise<void> => act(async () => {
    change()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await settle(() => sidebar.onOpenFolder('Old'))
  expect(host.querySelector('h1')?.textContent).toBe('Old')
  expect(continueButton()).toBeUndefined()

  await settle(() => sidebar.onOpenNote(note.path))
  expect(openedPlaces()).toEqual({ Old: { kind: 'note', path: note.path } })
  await settle(() => sidebar.onOpenFolder('Old'))
  expect(continueButton()?.textContent).toContain('Cells')

  await settle(() => continueButton()!.click())
  expect(sidebar.activeNote).toBe(note.path)

  await settle(() => sidebar.onOpenFolder('Old'))
  await settle(() => sidebar.onNoteMoved(note.path, null))
  expect(openedPlaces()).toEqual({})
  expect(continueButton()).toBeUndefined()
})

it('follows a renamed space with the place opened in it, and ignores notes outside every space', async () => {
  await act(() => Promise.resolve(sidebar.onOpenNote('Old/Cells.md')))
  await act(() => Promise.resolve(sidebar.onNoteMoved('Old', 'New')))
  expect(openedPlaces()).toEqual({ New: { kind: 'note', path: 'New/Cells.md' } })
  await act(() => Promise.resolve(sidebar.onOpenNote('Elsewhere.md')))
  expect(openedPlaces()).toEqual({ New: { kind: 'note', path: 'New/Cells.md' } })
})

it('makes the folder and the space of the sidebar’s New space only when it is created', async () => {
  const createNoteFolder = vi.fn((_parent: string, name: string) => Promise.resolve(name))
  Object.assign(window.api, {
    createNoteFolder,
    noteTree: () => Promise.resolve([]),
    pdfList: () => Promise.resolve([]),
    noteFiles: () => Promise.resolve([])
  })
  await act(() => Promise.resolve(sidebar.onNewSpace!()))
  const input = document.querySelector<HTMLInputElement>('[aria-label="Space name"]')!
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', 'Music', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(createNoteFolder).not.toHaveBeenCalled()
  await act(() => Promise.resolve([...document.querySelectorAll('button')].find((b) => b.textContent === 'Skip and create')!.click()))
  expect(createNoteFolder).toHaveBeenCalledExactlyOnceWith('', 'Music')
  expect(stored.spaces).toMatchObject({ Old: space, Music: { color: 'sky', pattern: 'dots' } })
  expect(sidebar.activeFolder).toBe('Music')
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('gives a plug-in its value once the space is made, and keeps the space when the plug-in fails', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(window.api, { createNoteFolder: (_parent: string, name: string) => Promise.resolve(name), noteTree: () => Promise.resolve([]), pdfList: () => Promise.resolve([]), noteFiles: () => Promise.resolve([]) })
  let spacesThen: unknown
  let viewThen: unknown
  const onCreated = vi.fn((_created: { path: string; value: unknown }, app: PluginHost): Promise<void> => {
    spacesThen = stored.spaces
    viewThen = app.view
    return Promise.reject(new Error('no such course'))
  })
  registrationsFor('school', ['space.setup'], registry).spaceSetup({
    id: 'course',
    title: 'Course',
    render: ({ onChange }) => <button onClick={() => onChange(42)}>Pick 42</button>,
    onCreated
  })
  const settle = (change: () => void): Promise<void> =>
    act(async () => {
      change()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  const press = (label: string): Promise<void> =>
    settle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)!.click())
  await settle(() => sidebar.onOpenNote('Old/Cells.md'))
  await settle(() => sidebar.onNewSpace!())
  const input = document.querySelector<HTMLInputElement>('[aria-label="Space name"]')!
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', 'Physics', input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await press('Step 6: Plug-ins')
  await press('Pick 42')
  expect(onCreated).not.toHaveBeenCalled()
  await press('Create space')
  registry.removePlugin('school')
  expect(onCreated).toHaveBeenCalledOnce()
  expect(onCreated.mock.calls[0][0]).toEqual({ path: 'Physics', value: 42 })
  expect(spacesThen).toHaveProperty(['Physics'])
  expect(viewThen).toMatchObject({ kind: 'folder', path: 'Physics', space: 'Physics' })
  expect(stored.spaces).toHaveProperty(['Physics'])
  expect(sidebar.activeFolder).toBe('Physics')
  expect(document.body.textContent).toContain('school: no such course')
  logged.mockRestore()
})

it('shows a space in the background of a plug-in while the plug-in is on, and in its own color otherwise', async () => {
  const backgrounds = [{ id: 'stars', label: 'Night stars', light: { background: '#eef0ff', ink: '#4b4fa833' }, dark: { background: '#14162e', ink: '#c9ccff40' } }]
  const listeners = new Set<() => void>()
  let groups: object[] = [{ pluginId: 'papers', pluginName: 'Study Papers', backgrounds }]
  Object.assign(window.api, {
    pluginBackgrounds: () => Promise.resolve(groups),
    onPluginsChanged: (tell: () => void) => {
      listeners.add(tell)
      return () => listeners.delete(tell)
    }
  })
  stored = { spaces: { Old: { ...space, background: 'plugin:papers/stars' } } }
  await loadSettings()
  act(() => root.unmount())
  root = createRoot(host)
  await act(() => Promise.resolve(root.render(<App />)))
  await act(() => Promise.resolve(sidebar.onOpenNote('Old/Cells.md')))
  const content = host.querySelector<HTMLElement>('.content')!
  expect(content.style.getPropertyValue('--own-light')).toBe('#eef0ff')
  groups = []
  await act(async () => {
    listeners.forEach((tell) => tell())
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(content.style.getPropertyValue('--own-light')).toBe('')
  expect(content.className).toContain('color-sky')
})

it('keeps its messages outside the page, which a dialog can make inert', async () => {
  await importSpace()
  const message = document.querySelector('.toast')!
  expect(message.closest('.toast-region')).not.toBeNull()
  expect(host.contains(message)).toBe(false)
})

it('follows a space that moves right after it arrived, though the caller has an older window state', async () => {
  const { onNoteMoved } = sidebar
  await importSpace()
  act(() => onNoteMoved('Course', 'Old/Course'))
  expect(Object.keys(stored.spaces as object)).toEqual(['Old', 'Old/Course'])
})

it('turns a space into a folder though a space inside it is shared, but not the shared one', async () => {
  stored = { spaces: { Old: space, 'Old/Shared': space }, sharedSpaces: { 's-00000000': 'Old/Shared' } }
  Object.assign(window.api, { sharedSpaces: () => Promise.resolve([{ doc: 's-00000000', path: 'Old/Shared', role: 'owner', owner: 'ada', members: [] }]) })
  await loadSettings()
  act(() => root.unmount())
  root = createRoot(host)
  await act(() => Promise.resolve(root.render(<App />)))
  await act(() => Promise.resolve())
  act(() => sidebar.onUnspace!('Old/Shared'))
  act(() => sidebar.onUnspace!('Old'))
  expect(Object.keys(stored.spaces as object)).toEqual(['Old/Shared'])
})
