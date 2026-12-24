// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteEntry } from '../../../shared/notes'
import { CARRY_TYPE } from '../dragItem'
import { registrationsFor, registry } from '../plugins/registry'
import { SharedSpacesContext, type SharedSpacesState } from '../sharedSpaces'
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
  registry.clear()
})

it('opens the search from its row', () => {
  const onSearch = vi.fn()
  act(() =>
    root.render(
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onSearch={onSearch}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onSyncSettings={vi.fn()}
        onHelp={vi.fn()}
        onDeleteDeck={vi.fn()}
        onForgetDeck={vi.fn()}
        onPrintDeck={vi.fn()}
        onShareDeck={vi.fn()}
        onExportDeck={vi.fn()}
        activeNote={null}
        onOpenNote={vi.fn()}
        activeFolder={null}
        onOpenFolder={vi.fn()}
        onNoteMoved={vi.fn()}
        settingsOpen={false}
        activePluginPage={null}
        onOpenPluginPage={vi.fn()}
        helpOpen={false}
        reload={() => Promise.resolve()}
        notify={vi.fn()}
        resizer={null}
        newDeckRequest={0}
      />
    )
  )
  const row = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.startsWith('Search'))!
  act(() => row.click())
  expect(onSearch).toHaveBeenCalledOnce()
})

it('shows All spaces, the calendar and the starred spaces at the top', () => {
  const onOpenFolder = vi.fn()
  const onSpaces = vi.fn()
  const onCalendar = vi.fn()
  act(() =>
    root.render(
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onSearch={vi.fn()}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onSyncSettings={vi.fn()}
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
        spaceFolders={new Set(['Languages/Spanish'])}
        favoriteSpaces={['Languages/Spanish']}
        onSpaces={onSpaces}
        onCalendar={onCalendar}
      />
    )
  )
  const rows = [...host.querySelectorAll<HTMLButtonElement>('button.tree-row')]
  expect(rows.map((r) => r.textContent?.trim()).slice(1, 5)).toEqual(['Home0', 'All spaces', 'Card graph', 'Calendar'])
  act(() => rows[2].click())
  expect(onSpaces).toHaveBeenCalled()
  act(() => rows[4].click())
  expect(onCalendar).toHaveBeenCalled()
  act(() => rows[5].click())
  expect(onOpenFolder).toHaveBeenCalledWith('Languages/Spanish')
})

it('supports dropping files, moving items, reordering favorites, and pinning spaces in Favorites', async () => {
  const onReorderFavorites = vi.fn()
  const onFavoriteSpace = vi.fn()
  const saveNoteFile = vi.fn(() => Promise.resolve('Spanish/Lecture.pdf'))
  const moveNote = vi.fn(() => Promise.resolve('Spanish/Inbox.md'))
  Object.assign((window as unknown as { api: object }).api, { saveNoteFile, moveNote })
  const mayLeave = vi.fn(() => Promise.resolve(true))
  const shared = { spaces: [], mayLeave, mayRemove: () => true } as unknown as SharedSpacesState
  act(() =>
    root.render(
      <SharedSpacesContext.Provider value={shared}>
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onSearch={vi.fn()}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onSyncSettings={vi.fn()}
        onHelp={vi.fn()}
        onDeleteDeck={vi.fn()}
        onForgetDeck={vi.fn()}
        onPrintDeck={vi.fn()}
        onShareDeck={vi.fn()}
        onExportDeck={vi.fn()}
        activeNote={null}
        onOpenNote={vi.fn()}
        activeFolder={null}
        onOpenFolder={vi.fn()}
        spaceFolders={new Set(['Spanish', 'Biology', 'Physics'])}
        onNoteMoved={vi.fn()}
        settingsOpen={false}
        activePluginPage={null}
        onOpenPluginPage={vi.fn()}
        helpOpen={false}
        reload={() => Promise.resolve()}
        notify={vi.fn()}
        resizer={null}
        newDeckRequest={0}
        favoriteSpaces={['Spanish', 'Biology']}
        onReorderFavorites={onReorderFavorites}
        onFavoriteSpace={onFavoriteSpace}
      />
      </SharedSpacesContext.Provider>
    )
  )
  const favGroup = host.querySelector('[aria-label="Starred spaces"]')!
  const favButtons = [...favGroup.querySelectorAll<HTMLButtonElement>('button.tree-row')]
  expect(favButtons.map((b) => b.title)).toEqual(['Spanish', 'Biology'])

  const pdf = new File(['%PDF'], 'Lecture.pdf', { type: 'application/pdf' })
  const dropFile = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(dropFile, {
    dataTransfer: {
      types: ['Files'],
      files: [pdf],
      items: [{ kind: 'file', getAsFile: () => pdf, webkitGetAsEntry: () => null }],
      getData: () => ''
    }
  })
  act(() => {
    favButtons[0].dispatchEvent(dropFile)
  })
  await vi.waitFor(() => expect(saveNoteFile).toHaveBeenCalledWith('Spanish', 'Lecture.pdf', pdf))

  const dropNote = new Event('drop', { bubbles: true, cancelable: true })
  const notePayload = JSON.stringify({ kind: 'note', path: 'Inbox.md' })
  Object.assign(dropNote, {
    dataTransfer: {
      types: [CARRY_TYPE],
      getData: (k: string) => (k === CARRY_TYPE ? notePayload : '')
    }
  })
  act(() => {
    favButtons[0].dispatchEvent(dropNote)
  })
  await vi.waitFor(() => expect(moveNote).toHaveBeenCalledWith('Inbox.md', 'Spanish'))
  expect(mayLeave).toHaveBeenLastCalledWith({ name: 'Inbox', from: 'Inbox.md', to: 'Spanish' })

  mayLeave.mockResolvedValue(false)
  act(() => {
    const again = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(again, { dataTransfer: { types: [CARRY_TYPE], getData: () => JSON.stringify({ kind: 'note', path: 'Spanish/Private/Diary.md' }) } })
    favButtons[0].dispatchEvent(again)
  })
  await act(async () => void (await Promise.resolve()))
  expect(mayLeave).toHaveBeenLastCalledWith({ name: 'Diary', from: 'Spanish/Private/Diary.md', to: 'Spanish' })
  expect(moveNote).toHaveBeenCalledTimes(1)

  favButtons[0].getBoundingClientRect = () => ({ top: 0, height: 32, bottom: 32, left: 0, right: 200, width: 200, x: 0, y: 0, toJSON: () => {} })
  const startFav = new Event('dragstart', { bubbles: true, cancelable: true })
  Object.assign(startFav, { dataTransfer: { effectAllowed: '', setData: () => {} } })
  act(() => {
    favButtons[1].dispatchEvent(startFav)
  })
  const overFav = new Event('dragover', { bubbles: true, cancelable: true })
  Object.assign(overFav, { clientY: 4, dataTransfer: { types: ['application/x-brainspace-favorite'], dropEffect: '' } })
  act(() => {
    favButtons[0].dispatchEvent(overFav)
  })
  const dropFav = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(dropFav, { dataTransfer: { types: ['application/x-brainspace-favorite'], getData: () => 'Biology' } })
  act(() => {
    favButtons[0].dispatchEvent(dropFav)
  })
  expect(onReorderFavorites).toHaveBeenCalledWith(['Biology', 'Spanish'])

  const favHeader = favGroup.querySelector('.tree-label')!
  const dropSpace = new Event('drop', { bubbles: true, cancelable: true })
  const spacePayload = JSON.stringify({ kind: 'folder', path: 'Physics' })
  Object.assign(dropSpace, {
    dataTransfer: {
      types: [CARRY_TYPE],
      getData: (k: string) => (k === CARRY_TYPE ? spacePayload : '')
    }
  })
  act(() => {
    favHeader.dispatchEvent(dropSpace)
  })
  expect(onFavoriteSpace).toHaveBeenCalledWith('Physics', true)
})

it('shows a plug-in entry placed in main below Card graph, and the others in the Plug-ins section', () => {
  const onOpenPluginPage = vi.fn()
  registrationsFor('chat', ['nav'], registry).nav({ id: 'chat', label: 'Chat', pageId: 'chat', params: { from: 'sidebar' }, placement: 'main' })
  registrationsFor('timer', ['nav'], registry).nav({ id: 'timer', label: 'Timer', pageId: 'timer' })
  act(() =>
    root.render(
      <Sidebar
        decks={[]}
        activeId={null}
        onOpen={vi.fn()}
        onSearch={vi.fn()}
        onGraph={vi.fn()}
        graphOpen={false}
        onSettings={vi.fn()}
        onSyncSettings={vi.fn()}
        onHelp={vi.fn()}
        onDeleteDeck={vi.fn()}
        onForgetDeck={vi.fn()}
        onPrintDeck={vi.fn()}
        onShareDeck={vi.fn()}
        onExportDeck={vi.fn()}
        activeNote={null}
        onOpenNote={vi.fn()}
        activeFolder={null}
        onOpenFolder={vi.fn()}
        onNoteMoved={vi.fn()}
        settingsOpen={false}
        activePluginPage={{ pluginId: 'chat', pageId: 'chat' }}
        onOpenPluginPage={onOpenPluginPage}
        helpOpen={false}
        reload={() => Promise.resolve()}
        notify={vi.fn()}
        resizer={null}
        newDeckRequest={0}
      />
    )
  )
  const rows = [...host.querySelectorAll<HTMLButtonElement>('button.tree-row')]
  const names = rows.map((row) => row.querySelector('.tree-name')?.textContent)
  const chat = names.indexOf('Chat')
  expect(names[chat - 1]).toBe('Card graph')
  expect(rows[chat].classList.contains('active')).toBe(true)
  const section = () => host.querySelector('[aria-label="Plug-ins"]')
  expect(section()?.textContent).toBe('Plug-insTimer')

  act(() => rows[chat].click())
  expect(onOpenPluginPage).toHaveBeenCalledWith('chat', 'chat', { from: 'sidebar' })

  act(() => registry.removePlugin('timer'))
  expect(section()).toBeNull()
  expect(host.textContent).toContain('Chat')

  act(() => registry.removePlugin('chat'))
  expect(host.textContent).not.toContain('Chat')
})
