// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { StudySession } from '../../../shared/api'
import { Study } from './Study'

const session: StudySession = {
  item: {
    card: { id: 1, deckId: 1, deckName: 'Verbs', front: 'essere', back: 'to be', tags: '', variants: [], suspended: false, kind: 'new', due: 0, reps: 0, lapses: 0 },
    intervals: ['1m', '6m', '10m', '4d'],
    queue: 'new',
    presentation: { type: 'basic' }
  },
  counts: { new: 1, learning: 0, review: 0 },
  nextLearningAt: null,
  showQuestionWithAnswer: true
} as unknown as StudySession

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    study: () => Promise.resolve(session),
    settings: () => Promise.resolve({}),
    setSetting: () => Promise.resolve(),
    mediaBase: () => Promise.resolve('http://127.0.0.1:1/t'),
    pluginInfo: () => Promise.resolve([]),
    onPluginsChanged: () => () => {}
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('takes the space bar for itself, not for a row of the sidebar that was clicked', async () => {
  const rowKey = vi.fn()
  act(() =>
    root.render(
      <>
        <div role="treeitem" aria-selected="false" tabIndex={0} onKeyDown={rowKey}>
          Italienisch
        </div>
        <Study deckId={[1]} deckName="Verbs" onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />
      </>
    )
  )
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(host.textContent).not.toContain('to be')
  const row = host.querySelector<HTMLElement>('[role="treeitem"]')!
  act(() => {
    row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
  })
  expect(host.textContent).toContain('to be')
  expect(rowKey).not.toHaveBeenCalled()
})
