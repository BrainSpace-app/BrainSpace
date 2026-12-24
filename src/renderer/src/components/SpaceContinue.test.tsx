// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { ContentNode } from '../../../shared/folders'
import { patchStudyPref, PDF_STUDY_PREFS, readStudyPrefs } from '../pdfStudyPrefs'
import { loadSettings, updateSetting } from '../settings'
import { SpaceContinue } from './SpaceContinue'

const nodes: ContentNode[] = [
  { kind: 'deck', deck: { id: 1, name: 'Grammar', icon: null } as DeckInfo, children: [] },
  { kind: 'pdf', entry: { kind: 'pdf', path: 'Uni/Slides.pdf', name: 'Slides.pdf' } }
]
const open = { onOpenDeck: vi.fn(), onOpenNote: vi.fn(), onOpenPdf: vi.fn() }

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = async (settings: Record<string, unknown>): Promise<HTMLButtonElement | null> => {
  window.api = { settings: () => Promise.resolve(settings), setSetting: () => Promise.resolve(), fileIcon: () => Promise.resolve(null) } as unknown as typeof window.api
  await loadSettings()
  await act(() => Promise.resolve(root.render(<SpaceContinue folder="Uni" nodes={nodes} {...open} />)))
  return host.querySelector('button')
}

it('names the PDF with the page last read, follows the reading, and opens it without a page of its own', async () => {
  const button = await show({ spaceResume: { Uni: { kind: 'pdf', path: 'Uni/Slides.pdf' } }, pdfStudyPrefs: { 'Uni/Slides.pdf': { page: 12 } } })
  expect(button?.title).toBe('Continue with “Slides”, page 12')
  act(() => updateSetting(PDF_STUDY_PREFS, readStudyPrefs, (now) => patchStudyPref(now, 'Uni/Slides.pdf', { page: 13 })))
  expect(button?.textContent).toContain('p. 13')
  act(() => button!.click())
  expect(open.onOpenPdf).toHaveBeenCalledExactlyOnceWith('Uni/Slides.pdf')
})

it('opens the deck', async () => {
  const button = await show({ spaceResume: { Uni: { kind: 'deck', id: 1 } } })
  expect(button?.textContent).toContain('Grammar')
  act(() => button!.click())
  expect(open.onOpenDeck).toHaveBeenCalledExactlyOnceWith(1)
})

it('shows nothing without a place, for one that is gone, and for broken settings', async () => {
  for (const spaceResume of [undefined, 'broken', { Uni: { kind: 'deck', id: 9 } }, { Uni: { kind: 'note', path: 'Uni/Gone.md' } }, { Uni: 5 }])
    expect(await show({ spaceResume })).toBeNull()
})

it('leaves the page out when the stored one is broken', async () => {
  const button = await show({ spaceResume: { Uni: { kind: 'pdf', path: 'Uni/Slides.pdf' } }, pdfStudyPrefs: { 'Uni/Slides.pdf': { page: 'x' } } })
  expect(button?.title).toBe('Continue with “Slides”')
})
