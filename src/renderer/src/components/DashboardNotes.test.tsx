// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { DEFAULT_LAYOUT, readLayout } from './DashboardSection'
import { DashboardNotes } from './DashboardNotes'
import { useNoteContents } from '../noteContents'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TREE: NoteEntry[] = [
  {
    kind: 'folder',
    path: 'Neuro',
    name: 'Neuro',
    children: [{ kind: 'folder', path: 'Neuro/Week 1', name: 'Week 1', children: [{ kind: 'note', path: 'Neuro/Week 1/Synapses.md', name: 'Synapses' }] }]
  },
  { kind: 'note', path: 'Ideas.md', name: 'Ideas' }
]

let root: Root
let host: HTMLElement

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function show(tree: NoteEntry[], onOpen = vi.fn()): Promise<typeof onOpen> {
  window.api = { noteTree: () => Promise.resolve(tree) } as Partial<BrainSpaceApi> as BrainSpaceApi
  await act(() => Promise.resolve(root.render(<DashboardNotes onOpen={onOpen} />)))
  return onOpen
}

describe('the notes on the home page', () => {
  it('lists every note with its folder and opens one on a click', async () => {
    const onOpen = await show(TREE)
    const buttons = [...host.querySelectorAll('button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['SynapsesNeuro / Week 1', 'Ideas'])
    act(() => buttons[0].click())
    expect(onOpen).toHaveBeenCalledWith('Neuro/Week 1/Synapses.md')
  })

  it('says where to make one when there are none', async () => {
    await show([])
    expect(host.textContent).toContain('No notes yet')
  })

  it('reads the notes folder once with the other views that show it', async () => {
    const noteTree = vi.fn(() => Promise.resolve(TREE))
    window.api = { noteTree } as Partial<BrainSpaceApi> as BrainSpaceApi
    function Sidebar() {
      useNoteContents()
      return null
    }
    await act(async () => {
      root.render(
        <>
          <Sidebar />
          <DashboardNotes onOpen={vi.fn()} />
        </>
      )
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
    expect(host.querySelectorAll('button')).toHaveLength(2)
    expect(noteTree).toHaveBeenCalledTimes(1)
  })

  it('is a section of the start page, also in layouts saved before it', () => {
    const old = DEFAULT_LAYOUT.filter((b) => b.id !== 'notes')
    expect(readLayout(old).map((b) => b.id)).toEqual(DEFAULT_LAYOUT.map((b) => b.id))
  })
})
