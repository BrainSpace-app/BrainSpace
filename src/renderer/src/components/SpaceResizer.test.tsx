// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { NoteEntry } from '../../../shared/notes'
import { DEFAULT_SPACE_DEFAULTS, type Space, type SpaceModule } from '../../../shared/spaces'
import { ALL_WIDTHS, readShownWidths, shownWidth } from '../../../shared/spaceWidths'
import css from '../css/SpaceView.module.css?raw'
import { clearUndo } from '../undo'
import { FolderPage } from '../views/FolderPage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const tree: NoteEntry[] = [
  { kind: 'folder', path: 'Uni', name: 'Uni', children: [{ kind: 'note', path: 'Uni/Loose.md', name: 'Loose' }] }
]
const text = (id: string, w: number): SpaceModule => ({ id, kind: 'text', html: id, w, collapsed: false })
const spaceOf = (...modules: SpaceModule[]): Space => ({ color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'Week 1', collapsed: false, modules }] })

let root: Root
let host: HTMLElement
let space: Space
let saves: number
let boxes: MockInstance<() => DOMRect>
let capture: ReturnType<typeof vi.fn<(pointer: number) => void>>

const settle = (): Promise<void> =>
  act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })

function render(): void {
  const revise = (update: (now: Space) => Space): void => {
    space = update(space)
    saves++
    render()
  }
  act(() =>
    root.render(
      <FolderPage decks={[]} path="Uni" onOpenDeck={vi.fn()} onOpenNote={vi.fn()} onOpenFolder={vi.fn()} space={space} spaceDefaults={DEFAULT_SPACE_DEFAULTS} onReviseSpace={revise} />
    )
  )
}

async function open(start: Space): Promise<void> {
  space = start
  saves = 0
  render()
  await settle()
}

const module = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-module="${id}"]`)!
const handle = (id: string): HTMLElement => module(id).querySelector<HTMLElement>('[role="separator"]')!
const widths = (): number[] => space.groups.flatMap((g) => g.modules.map((m) => m.w))
const pointer = (target: HTMLElement, type: string, clientX: number, init: PointerEventInit = {}): PointerEvent => {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX, ...init })
  act(() => void target.dispatchEvent(event))
  return event
}
const press = (target: EventTarget, key: string): void => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const button = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label)!
const undo = async (): Promise<void> => {
  act(() => button('Undo').click())
  await settle()
}

beforeEach(() => {
  clearUndo()
  Object.assign(window, {
    innerWidth: 1200,
    api: {
      pdfList: () => Promise.resolve([]),
      getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
      noteTree: () => Promise.resolve(tree),
      readNote: () => Promise.resolve('# Loose'),
      noteFiles: () => Promise.resolve([]),
      setSetting: () => Promise.resolve()
    }
  })
  boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect')
  boxes.mockImplementation(function (this: Element) {
    const id = (this as HTMLElement).dataset.module
    if (!id) return new DOMRect(100, 0, 1000, 100)
    const width = space.groups[0].modules.find((m) => m.id === id)?.w ?? 1
    return new DOMRect(100, 0, width * 250, 100)
  })
  capture = vi.fn<(pointer: number) => void>()
  Element.prototype.setPointerCapture = capture
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('dragging the edge of a widget', () => {
  it('previews whole columns, saves once on release and is one undo step', async () => {
    await open(spaceOf(text('a', 2)))
    const down = pointer(handle('a'), 'pointerdown', 603)
    expect(down.defaultPrevented).toBe(true)
    expect(capture).toHaveBeenCalledWith(1)
    pointer(handle('a'), 'pointermove', 800)
    expect(module('a').style.gridColumn).toBe('span 3')
    expect(handle('a').getAttribute('aria-valuenow')).toBe('75')
    pointer(handle('a'), 'pointermove', 1100)
    expect(module('a').style.gridColumn).toBe('span 4')
    expect(saves).toBe(0)
    pointer(handle('a'), 'pointerup', 1100)
    pointer(handle('a'), 'lostpointercapture', 1100)
    expect([widths(), saves]).toEqual([[4], 1])
    expect(module('a').style.gridColumn).toBe('')
    expect(button('Undo').title).toContain('Resized')
    await undo()
    expect(widths()).toEqual([2])
    expect(button('Undo').disabled).toBe(true)
  })

  it.each(['Escape', 'pointercancel', 'lostpointercapture'])('leaves the width alone after %s', async (how) => {
    await open(spaceOf(text('a', 2)))
    pointer(handle('a'), 'pointerdown', 600)
    pointer(handle('a'), 'pointermove', 1100)
    if (how === 'Escape') press(window, how)
    else pointer(handle('a'), how, 1100)
    expect(module('a').style.gridColumn).toBe('')
    expect(handle('a').getAttribute('aria-valuenow')).toBe('50')
    pointer(handle('a'), 'pointermove', 850)
    pointer(handle('a'), 'pointerup', 850)
    expect([widths(), saves]).toEqual([[2], 0])
  })

  it('saves nothing when released where it began, and ignores other buttons and pointers', async () => {
    await open(spaceOf(text('a', 2)))
    pointer(handle('a'), 'pointerdown', 600, { button: 2 })
    pointer(handle('a'), 'pointermove', 1100)
    expect(module('a').style.gridColumn).toBe('')
    pointer(handle('a'), 'pointerdown', 600)
    pointer(handle('a'), 'pointermove', 1100, { pointerId: 2 })
    pointer(handle('a'), 'pointermove', 1100)
    pointer(handle('a'), 'pointermove', 600)
    pointer(handle('a'), 'pointerup', 600)
    expect(saves).toBe(0)
  })

  it('works with the columns a narrower page shows, and keeps a width it does not show', async () => {
    await open(spaceOf(text('a', 3)))
    module('a').style.setProperty('--shown-widths', '2 4')
    boxes.mockReturnValue(new DOMRect(100, 0, 1000, 100))
    pointer(handle('a'), 'pointerdown', 1100)
    pointer(handle('a'), 'pointermove', 1000)
    pointer(handle('a'), 'pointerup', 1000)
    expect([widths(), saves]).toEqual([[3], 0])
    pointer(handle('a'), 'pointerdown', 1100)
    pointer(handle('a'), 'pointermove', 700)
    expect(module('a').style.gridColumn).toBe('span 2')
    pointer(handle('a'), 'pointerup', 700)
    expect(widths()).toEqual([2])
  })

  it('does not start dragging the widget itself', async () => {
    await open(spaceOf({ id: 'n', kind: 'note', path: 'Uni/Loose.md', w: 3, collapsed: false }))
    const event = new Event('dragstart', { bubbles: true, cancelable: true })
    act(() => void handle('n').dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    expect(module('n').className).not.toContain('lifted')
  })
})

it('changes the width with the keyboard, each press a step to undo', async () => {
  await open(spaceOf(text('a', 2)))
  const edge = handle('a')
  expect([edge.tabIndex, edge.getAttribute('aria-valuemin'), edge.getAttribute('aria-valuemax'), edge.getAttribute('aria-valuetext')]).toEqual([0, '25', '100', '50%'])
  press(edge, 'ArrowRight')
  expect(widths()).toEqual([3])
  press(edge, 'End')
  press(edge, 'ArrowRight')
  expect([widths(), saves]).toEqual([[4], 2])
  await undo()
  expect(widths()).toEqual([3])
  await undo()
  expect(widths()).toEqual([2])
})

it('has a handle on widgets with and without a heading, but not on what is new in the space or listed in rows', async () => {
  const modules: SpaceModule[] = [text('a', 1), { id: 'i', kind: 'image', image: null, size: 'small', w: 2, collapsed: false }, { id: 's', kind: 'todo', title: 'Do', items: [], w: 1, collapsed: false }]
  await open(spaceOf(...modules))
  expect(modules.every((m) => handle(m.id))).toBe(true)
  expect(host.querySelector('[data-group="unsorted"] [data-module]')).not.toBeNull()
  expect(host.querySelector('[data-group="unsorted"] [role="separator"]')).toBeNull()

  const listed = spaceOf(text('a', 1))
  await open({ ...listed, groups: [...listed.groups, { id: 'l', title: 'Notes', collapsed: false, modules: [{ id: 'n', kind: 'note', path: 'Uni/Loose.md', w: 2, collapsed: false }] }] })
  expect(handle('n')).toBeNull()
})

describe('collapse all and expand all', () => {
  const openMenu = async (): Promise<string[]> => {
    act(() => void button('More space actions').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
    await settle()
    return [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim()).filter((label) => label.endsWith(' all'))
  }
  const choose = async (label: string): Promise<void> => {
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent.trim() === label)!.click())
    await settle()
  }
  const folds = (): (string | null)[] => [...host.querySelectorAll('[data-group]')].map((g) => g.getAttribute('data-state'))

  it('folds every group with what is new as one undo step, and offers only what changes something', async () => {
    const start = spaceOf(text('a', 2))
    await open({ ...start, groups: [...start.groups, { id: 'h', title: 'Week 2', collapsed: true, modules: [] }] })
    expect(folds()).toEqual(['open', 'closed', 'open'])
    expect(await openMenu()).toEqual(['Collapse all', 'Expand all'])
    await choose('Collapse all')
    expect(folds()).toEqual(['closed', 'closed', 'closed'])
    expect(space.groups[0].modules[0].collapsed).toBe(false)
    expect(await openMenu()).toEqual(['Expand all'])
    await choose('Expand all')
    expect(folds()).toEqual(['open', 'open', 'open'])
    expect(await openMenu()).toEqual(['Collapse all'])
    press(document.querySelector('[role="menu"]')!, 'Escape')
    await settle()
    expect(button('Undo').title).toContain('Expanded all groups')
    await undo()
    expect(folds()).toEqual(['closed', 'closed', 'closed'])
    await undo()
    expect(folds()).toEqual(['open', 'closed', 'open'])
    expect(button('Undo').disabled).toBe(true)
  })
})

it('matches the spans in the style sheet of the space', () => {
  const spans = new Map([1, 2, 3, 4].map((w) => [w, w]))
  const parts = [/@container \(max-width: 52rem\) \{\s*\.w1[\s\S]*?\n\}/, /@container \(max-width: 32rem\) \{\s*\.w1[\s\S]*?\n\}/].map((part) => css.match(part)![0])
  for (const part of parts) {
    for (const [, selectors, span] of part.matchAll(/((?:\.w\d(?:, )?)+) \{ grid-column: span (\d)/g))
      for (const [, w] of selectors.matchAll(/\.w(\d)/g)) spans.set(Number(w), Number(span))
    const shown = readShownWidths(part.match(/--shown-widths: ([\d ]+)/)![1])
    expect([...spans.values()]).toEqual(ALL_WIDTHS.map((w) => shownWidth(w, shown)))
  }
})
