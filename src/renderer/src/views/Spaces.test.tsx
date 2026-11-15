// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, CollectionInfo, SpaceInfo } from '../../../shared/api'
import { Spaces } from './Spaces'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const space = (id: number, name: string, collectionId: number | null, review = 0): SpaceInfo => ({
  id,
  name,
  color: '#6FD3A8',
  examDate: null,
  notesFolder: name,
  position: id,
  collectionId,
  deckIds: [],
  counts: { new: 0, learning: 0, review },
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  total: 0,
  noteCount: 0
})

const collections: CollectionInfo[] = [
  { id: 1, name: 'Semester 1', position: 0 },
  { id: 2, name: 'Languages', position: 1 }
]
const spaces = [space(10, 'Chemistry', 1, 4), space(11, 'Physics', 1, 2), space(12, 'Spanish', null)]

let root: Root
let host: HTMLElement
let api: { [K in 'createSpace' | 'createCollection' | 'renameCollection' | 'deleteCollection' | 'moveSpaceToCollection']: ReturnType<typeof vi.fn> }
let reload: ReturnType<typeof vi.fn<() => Promise<void>>>
let openSpace: ReturnType<typeof vi.fn<(id: number) => void>>

beforeEach(() => {
  api = {
    createSpace: vi.fn(() => Promise.resolve(space(13, 'Biology', null))),
    createCollection: vi.fn(() => Promise.resolve({ id: 3, name: 'New', position: 2 })),
    renameCollection: vi.fn(() => Promise.resolve()),
    deleteCollection: vi.fn(() => Promise.resolve()),
    moveSpaceToCollection: vi.fn(() => Promise.resolve())
  }
  ;(window as unknown as { api: Partial<BrainSpaceApi> }).api = api as unknown as Partial<BrainSpaceApi>
  reload = vi.fn<() => Promise<void>>(() => Promise.resolve())
  openSpace = vi.fn<(id: number) => void>()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root.render(
      <Spaces
        spaces={spaces}
        collections={collections}
        decks={[]}
        notes={[]}
        onOpenSpace={openSpace}
        onOpenDeck={() => {}}
        onOpenNote={() => {}}
        onStudy={() => {}}
        reload={reload}
        notify={() => {}}
        newSpaceRequest={0}
      />
    )
  )
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
})

const section = (name: string): HTMLElement => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!
const menuButton = (name: string): HTMLElement => host.querySelector<HTMLElement>(`[aria-label="${name}: more"]`)!
const tileNames = (name: string): string[] =>
  [...section(name).querySelectorAll('[aria-label$=": more"]')]
    .map((el) => el.getAttribute('aria-label')!.replace(/: more$/, ''))
    .filter((label) => label !== name)

const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

async function pick(trigger: HTMLElement, item: string): Promise<void> {
  act(() => {
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
  })
  const menuItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === item)
  if (!menuItem) throw new Error(`No menu item “${item}”`)
  act(() => menuItem.click())
  await settle()
}

async function drag(name: string, target: HTMLElement): Promise<void> {
  const dataTransfer = new DataTransfer()
  for (const [type, element] of [['dragstart', menuButton(name).parentElement!], ['dragover', target], ['drop', target]] as const)
    act(() => {
      // happy-dom leaves out the init's dataTransfer
      const event = new DragEvent(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
      element.dispatchEvent(event)
    })
  await settle()
}

describe('start screen collections', () => {
  it('shows each collection with its spaces, and the rest under Other spaces', () => {
    expect(tileNames('Semester 1')).toEqual(['Chemistry', 'Physics'])
    expect(section('Semester 1').textContent).toContain('2 spaces · 6 cards to review')
    expect(section('Languages').textContent).toContain('No spaces yet')
    expect(tileNames('Other spaces')).toEqual(['Spanish'])
  })

  const typeName = (input: HTMLInputElement, name: string): void =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

  it('creates a space in a dialog opened by the split button', async () => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'New space' && b.closest('[role="group"]'))!
    act(() => button.click())
    const input = document.querySelector<HTMLInputElement>('#new-space-name')!
    expect(input.closest('[role="dialog"]')).not.toBeNull()
    typeName(input, 'Biology')
    act(() => input.form!.requestSubmit())
    await settle()
    expect(api.createSpace).toHaveBeenCalledWith('Biology', null)
    expect(document.querySelector('#new-space-name')).toBeNull()
  })

  it('creates a space right in the collection chosen in the dialog', async () => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'New space' && b.closest('[role="group"]'))!
    act(() => button.click())
    const trigger = document.querySelector<HTMLElement>('[aria-labelledby="new-space-collection"]')!
    expect(trigger.textContent).toBe('No collection')
    act(() => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
    })
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options.map((o) => o.textContent)).toEqual(['No collection', 'Semester 1', 'Languages'])
    act(() => options[2].click())
    const input = document.querySelector<HTMLInputElement>('#new-space-name')!
    typeName(input, 'Italian')
    act(() => input.form!.requestSubmit())
    await settle()
    expect(api.createSpace).toHaveBeenCalledWith('Italian', 2)
  })

  it('creates a collection in a dialog opened from the split button’s menu', async () => {
    await pick(host.querySelector<HTMLElement>('[aria-label="More to create"]')!, 'New collection')
    const input = document.querySelector<HTMLInputElement>('#new-collection-name')!
    expect(input.closest('[role="dialog"]')).not.toBeNull()
    typeName(input, 'Hobbies')
    act(() => input.form!.requestSubmit())
    await settle()
    expect(api.createCollection).toHaveBeenCalledWith('Hobbies')
    expect(reload).toHaveBeenCalled()
    expect(document.querySelector('#new-collection-name')).toBeNull()
  })

  it('opens a space from anywhere on its card, but not from its menu', async () => {
    const card = menuButton('Spanish').closest<HTMLElement>('[data-slot="card"]')!
    act(() => card.querySelector<HTMLElement>('[data-slot="card-footer"]')!.click())
    expect(openSpace).toHaveBeenCalledTimes(1)
    expect(openSpace).toHaveBeenCalledWith(12)
    await pick(menuButton('Spanish'), 'Move to Languages')
    expect(openSpace).toHaveBeenCalledTimes(1)
  })

  it('moves a space between collections from its tile menu', async () => {
    await pick(menuButton('Spanish'), 'Move to Languages')
    expect(api.moveSpaceToCollection).toHaveBeenCalledWith(12, 2)
    await pick(menuButton('Chemistry'), 'Remove from collection')
    expect(api.moveSpaceToCollection).toHaveBeenCalledWith(10, null)
  })

  it('moves a space by dragging its tile onto a collection or onto Other spaces', async () => {
    await drag('Spanish', section('Languages'))
    expect(api.moveSpaceToCollection).toHaveBeenCalledWith(12, 2)
    await drag('Chemistry', section('Other spaces'))
    expect(api.moveSpaceToCollection).toHaveBeenCalledWith(10, null)
    await drag('Physics', section('Semester 1'))
    expect(api.moveSpaceToCollection).toHaveBeenCalledTimes(2)
  })

  it('deletes a collection from its menu', async () => {
    await pick(menuButton('Languages'), 'Delete collection')
    expect(api.deleteCollection).toHaveBeenCalledWith(2)
  })
})
