// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteEntry } from '../../../shared/notes'
import { Sidebar } from './Sidebar'

const notes: NoteEntry[] = [
  {
    kind: 'folder',
    path: 'Spanish',
    name: 'Spanish',
    children: [{ kind: 'folder', path: 'Spanish/Verbs', name: 'Verbs', children: [] }]
  },
  { kind: 'note', path: 'Inbox.md', name: 'Inbox' }
]

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    noteTree: () => Promise.resolve(notes),
    searchCards: () => Promise.resolve([]),
    searchNotes: () => Promise.resolve([]),
    getSetting: () => Promise.resolve(null),
    setSetting: () => Promise.resolve()
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('finds folders by name or path, and opens their page', async () => {
  const onOpenFolder = vi.fn()
  act(() =>
    root.render(
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onOpenCard={vi.fn()}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onHelp={vi.fn()}
        onDeleteDeck={vi.fn()}
        onForgetDeck={vi.fn()}
        onPrintDeck={vi.fn()}
        onShareDeck={vi.fn()}
        onExportDeck={vi.fn()}
        activeNote={null}
        onOpenNote={vi.fn()}
        activeFolder={null}
        onOpenFolder={onOpenFolder}
        onNoteMoved={vi.fn()}
        settingsOpen={false}
        activePluginPage={null}
        onOpenPluginPage={vi.fn()}
        helpOpen={false}
        reload={() => Promise.resolve()}
        notify={vi.fn()}
        resizer={null}
        newDeckRequest={0}
        searchRequest={0}
      />
    )
  )
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!
  expect(search.placeholder).toContain('folders')
  vi.useFakeTimers()
  act(() => {
    Reflect.set(Object.getPrototypeOf(search) as object, 'value', 'verb', search)
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  vi.useRealTimers()
  const labels = [...host.querySelectorAll('.tree-label')].map((el) => el.textContent)
  expect(labels).toContain('Folders')
  const result = [...host.querySelectorAll<HTMLButtonElement>('button.result')].find((b) => b.title === 'Spanish/Verbs')!
  expect(result.textContent).toContain('Verbs')
  act(() => result.click())
  expect(onOpenFolder).toHaveBeenCalledWith('Spanish/Verbs')
})

it('finds spaces apart from folders, and opens them', async () => {
  const onOpenFolder = vi.fn()
  act(() =>
    root.render(
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onOpenCard={vi.fn()}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onHelp={vi.fn()}
        onDeleteDeck={vi.fn()}
        onForgetDeck={vi.fn()}
        onPrintDeck={vi.fn()}
        onShareDeck={vi.fn()}
        onExportDeck={vi.fn()}
        activeNote={null}
        onOpenNote={vi.fn()}
        activeFolder={null}
        onOpenFolder={onOpenFolder}
        spaceFolders={new Set(['Spanish/Verbs'])}
        onNoteMoved={vi.fn()}
        settingsOpen={false}
        activePluginPage={null}
        onOpenPluginPage={vi.fn()}
        helpOpen={false}
        reload={() => Promise.resolve()}
        notify={vi.fn()}
        resizer={null}
        newDeckRequest={0}
        searchRequest={0}
      />
    )
  )
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!
  expect(search.placeholder).toContain('spaces')
  vi.useFakeTimers()
  act(() => {
    Reflect.set(Object.getPrototypeOf(search) as object, 'value', 'verb', search)
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  vi.useRealTimers()
  const labels = [...host.querySelectorAll('.tree-label')].map((el) => el.textContent)
  expect(labels).toContain('Spaces')
  expect(labels).not.toContain('Folders')
  const result = [...host.querySelectorAll<HTMLButtonElement>('button.result')].find((b) => b.title === 'Spanish/Verbs')!
  expect(result.textContent).toContain('Verbs')
  act(() => result.click())
  expect(onOpenFolder).toHaveBeenCalledWith('Spanish/Verbs')
})

it('shows Spaces and the favorite spaces at the top', () => {
  const onOpenFolder = vi.fn()
  const onSpaces = vi.fn()
  act(() =>
    root.render(
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onOpenCard={vi.fn()}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onHelp={vi.fn()}
        onDeleteDeck={vi.fn()}
        onForgetDeck={vi.fn()}
        onPrintDeck={vi.fn()}
        onShareDeck={vi.fn()}
        onExportDeck={vi.fn()}
        activeNote={null}
        onOpenNote={vi.fn()}
        activeFolder={null}
        onOpenFolder={onOpenFolder}
        onNoteMoved={vi.fn()}
        settingsOpen={false}
        activePluginPage={null}
        onOpenPluginPage={vi.fn()}
        helpOpen={false}
        reload={() => Promise.resolve()}
        notify={vi.fn()}
        resizer={null}
        newDeckRequest={0}
        searchRequest={0}
        favoriteSpaces={['Languages/Spanish']}
        onSpaces={onSpaces}
      />
    )
  )
  const rows = [...host.querySelectorAll<HTMLButtonElement>('button.tree-row')]
  expect(rows.map((r) => r.textContent?.trim()).slice(0, 3)).toEqual(['All decks000', 'Card graph', 'Spaces'])
  act(() => rows[2].click())
  expect(onSpaces).toHaveBeenCalled()
  act(() => rows[3].click())
  expect(onOpenFolder).toHaveBeenCalledWith('Languages/Spanish')
})
