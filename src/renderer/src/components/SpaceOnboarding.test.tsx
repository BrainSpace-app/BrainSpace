// @vitest-environment happy-dom
import { act } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderOptions } from '../../../shared/api'
import type { NoteEntry } from '../../../shared/notes'
import { DEFAULT_SPACE_DEFAULTS, type Space, type SpaceDefaults } from '../../../shared/spaces'
import type { PluginBackgroundGroup } from '../../../shared/pluginBackgrounds'
import type { PluginSpaceSetup } from '../../../shared/pluginUi'
import { SpaceBackgroundsContext } from '../plugins/backgrounds'
import { registrationsFor, registry } from '../plugins/registry'
import type { SpaceSetupValues } from '../plugins/spaceSetup'
import type { SpacePlace, SpaceTarget } from '../spaceOnboarding'
import { SpaceOnboarding } from './SpaceOnboarding'

const notes: NoteEntry[] = [
  { kind: 'folder', path: 'Art', name: 'Art', children: [{ kind: 'note', path: 'Art/Colors.md', name: 'Colors' }] },
  { kind: 'folder', path: 'Uni', name: 'Uni', children: [{ kind: 'folder', path: 'Uni/Biology', name: 'Biology', children: [] }] }
]

const PAPERS: PluginBackgroundGroup[] = [
  {
    pluginId: 'papers',
    pluginName: 'Study Papers',
    backgrounds: [
      { id: 'stars', label: 'Night stars', light: { background: '#eef0ff', ink: '#4b4fa833' }, dark: { background: '#14162e', ink: '#c9ccff40' }, color: 'lilac', pattern: 'rings' }
    ]
  }
]

let root: Root
let host: HTMLElement
const onCreate = vi.fn<(place: SpacePlace, space: Space, limits: FolderOptions | null, setups: SpaceSetupValues) => Promise<void>>()
const onClose = vi.fn()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    noteTree: () => Promise.resolve(notes),
    pdfList: () => Promise.resolve([]),
    noteFiles: () => Promise.resolve([]),
    getFolderOptions: () => Promise.resolve({ newPerDay: 7, reviewsPerDay: null })
  }
  onCreate.mockReset().mockResolvedValue(undefined)
  onClose.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.restoreAllMocks()
})

const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

async function open(target: SpaceTarget = { kind: 'new', parent: '' }, defaults: SpaceDefaults = DEFAULT_SPACE_DEFAULTS): Promise<void> {
  act(() => root.render(<SpaceOnboarding target={target} decks={[]} defaults={defaults} onCreate={onCreate} onClose={onClose} />))
  await settle()
}

const dialog = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"]')!
const button = (label: string): HTMLButtonElement =>
  [...dialog().querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!
const card = (name: string): HTMLButtonElement => [...dialog().querySelectorAll('button')].find((b) => b.querySelector('strong')?.textContent === name)!
const nameInput = (): HTMLInputElement | null => dialog().querySelector('[aria-label="Space name"]')
const currentStep = (): string | null => dialog().querySelector('[aria-current="step"]')!.getAttribute('aria-label')
const alertText = (): string | null | undefined => dialog().querySelector('[role="alert"]')?.textContent

async function click(element: HTMLElement): Promise<void> {
  act(() => element.click())
  await settle()
}

function type(input: HTMLInputElement, value: string): void {
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', value, input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function pressEnter(from: Element = document.activeElement!, init: KeyboardEventInit = {}): Promise<boolean> {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
  act(() => void from.dispatchEvent(event))
  await settle()
  return event.defaultPrevented
}

async function submitName(name: string): Promise<void> {
  type(nameInput()!, name)
  act(() => void nameInput()!.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  await settle()
}

describe('SpaceOnboarding', () => {
  it('asks for the name, the icon, the background and the start, and creates the space with them', async () => {
    await open()
    expect(document.activeElement).toBe(nameInput())
    await submitName(' Chemistry ')
    expect(currentStep()).toBe('Step 2: Icon')
    expect(document.activeElement?.textContent).toBe('Pick an icon')
    await vi.waitFor(async () => {
      await settle()
      expect(button('Atom')).toBeDefined()
    })
    await click(button('Atom'))
    await pressEnter(button('Atom'))
    expect(currentStep()).toBe('Step 3: Background')
    await click(button('Mint'))
    await click(button('Grid'))
    await click(button('Next'))
    expect(currentStep()).toBe('Step 4: Start')
    await click(card('Exam prep'))
    expect(card('Exam prep').getAttribute('aria-pressed')).toBe('true')
    expect(dialog().textContent).toContain('Bookmarks')
    await click(button('Next'))
    expect(currentStep()).toBe('Step 5: Daily goal')
    expect(card('No limit').getAttribute('aria-pressed')).toBe('true')
    await click(card('Steady'))
    expect(onCreate).not.toHaveBeenCalled()
    await click(button('Create space'))
    expect(onCreate).toHaveBeenCalledOnce()
    const [place, space, limits] = onCreate.mock.calls[0]
    expect(place).toEqual({ kind: 'new', parent: '', name: 'Chemistry' })
    expect(limits).toEqual({ newPerDay: 10, reviewsPerDay: 100 })
    expect(space).toMatchObject({ icon: 'Atom', color: 'mint', pattern: 'grid' })
    expect(space.groups.map((g) => g.title)).toEqual(['Exam', 'Progress', 'To-dos', 'Decks', 'Bookmarks'])
  })

  it('creates the space with the defaults right after the name', async () => {
    await open({ kind: 'new', parent: 'Uni' }, { ...DEFAULT_SPACE_DEFAULTS, color: 'lilac', pattern: 'lines' })
    type(nameInput()!, 'Physics')
    await click(button('Skip and create'))
    const [place, space] = onCreate.mock.calls[0]
    expect(place).toEqual({ kind: 'new', parent: 'Uni', name: 'Physics' })
    expect(space).toMatchObject({ color: 'lilac', pattern: 'lines', groups: [{ title: 'Overview' }] })
    expect(space.icon).toBeUndefined()
  })

  it('creates the space with a background of a plug-in', async () => {
    act(() =>
      root.render(
        <SpaceBackgroundsContext.Provider value={PAPERS}>
          <SpaceOnboarding target={{ kind: 'folder', path: 'Art' }} decks={[]} defaults={DEFAULT_SPACE_DEFAULTS} onCreate={onCreate} onClose={onClose} />
        </SpaceBackgroundsContext.Provider>
      )
    )
    await settle()
    await click(button('Next'))
    await click(button('Night stars'))
    expect(await pressEnter(button('Night stars'))).toBe(true)
    expect(currentStep()).toBe('Step 3: Start')
    await click(button('Skip and create'))
    expect(onCreate.mock.calls[0][1]).toMatchObject({ color: 'lilac', pattern: 'rings', background: 'plugin:papers/stars' })
  })

  it('keeps the groups of the preview in place when the look changes, and brings in new ones with another start', async () => {
    await open({ kind: 'folder', path: 'Art' })
    const group = (title: string) => [...dialog().querySelectorAll<HTMLElement>('[class*="groupTitle"]')].find((g) => g.textContent === title)
    const before = group('Notes')!
    await click(button('Next'))
    await click(button('Rose'))
    await click(button('Waves'))
    expect(group('Notes')).toBe(before)
    await click(button('Next'))
    await click(card('Exam prep'))
    expect(group('Notes')).not.toBe(before)
  })

  it('creates nothing when it is cancelled at any step', async () => {
    await open()
    await click(button('Cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
    await submitName('Physics')
    await click(button('Close without creating'))
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(onClose).toHaveBeenCalledTimes(3)
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('reports a name that is taken or not allowed at the name step', async () => {
    await open()
    await submitName('art')
    expect(currentStep()).toBe('Step 1: Name')
    expect(alertText()).toContain('“art” already exists here')
    expect(nameInput()!.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(nameInput())
    type(nameInput()!, 'a/b')
    expect(alertText()).toBeUndefined()
    await click(button('Skip and create'))
    expect(alertText()).toContain('cannot contain')
    await click(button('Step 3: Background'))
    expect(currentStep()).toBe('Step 1: Name')
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('keeps every choice when the folder cannot be made, and says why at the name', async () => {
    onCreate.mockRejectedValueOnce(new Error('“Physics” already exists'))
    await open()
    await submitName('Physics')
    await click(button('Next'))
    await click(button('Peach'))
    await click(button('Skip and create'))
    expect(currentStep()).toBe('Step 1: Name')
    expect(alertText()).toBe('“Physics” already exists')
    expect(document.activeElement).toBe(nameInput())
    expect(nameInput()!.value).toBe('Physics')
    await submitName('Physics 2')
    await click(button('Skip and create'))
    expect(onCreate).toHaveBeenLastCalledWith({ kind: 'new', parent: '', name: 'Physics 2' }, expect.objectContaining({ color: 'peach' }), null, {})
  })

  it('goes on with Enter, leaves a new choice to it first, and ignores a held key', async () => {
    await open()
    await submitName('Physics')
    expect(await pressEnter(undefined, { repeat: true })).toBe(true)
    expect(currentStep()).toBe('Step 2: Icon')
    await pressEnter()
    expect(currentStep()).toBe('Step 3: Background')
    expect(await pressEnter(button('Sun'))).toBe(false)
    expect(currentStep()).toBe('Step 3: Background')
    expect(await pressEnter(button('Sky'))).toBe(true)
    expect(currentStep()).toBe('Step 4: Start')
    await click(button('Back'))
    expect(currentStep()).toBe('Step 3: Background')
  })

  it('goes from the icon search to its first result with Enter', async () => {
    await open()
    await submitName('Physics')
    const search = dialog().querySelector<HTMLInputElement>('[type="search"]')!
    type(search, 'atom')
    await vi.waitFor(async () => {
      await settle()
      expect(button('Atom')).toBeDefined()
    })
    await pressEnter(search)
    expect(currentStep()).toBe('Step 2: Icon')
    expect(document.activeElement?.getAttribute('role')).toBe('radio')
  })

  it('takes a folder as it is: no name to ask, and what is in it sorted into groups', async () => {
    await open({ kind: 'folder', path: 'Art' })
    expect(nameInput()).toBeNull()
    expect(currentStep()).toBe('Step 1: Icon')
    expect(dialog().textContent).toContain('Make “Art” a space')
    await click(button('Skip and create'))
    const [place, space] = onCreate.mock.calls[0]
    expect(place).toEqual({ kind: 'folder', path: 'Art' })
    expect(space.groups.map((g) => g.title)).toEqual(['Overview', 'Notes'])
  })

  it('shows the daily limits a folder has, and leaves them alone unless another pace is picked', async () => {
    await open({ kind: 'folder', path: 'Art' })
    await click(button('Step 4: Daily goal'))
    expect(dialog().querySelector<HTMLInputElement>('[aria-label="New cards per day"]')!.value).toBe('7')
    expect(dialog().querySelector('[aria-label="Pace"] [aria-pressed="true"]')).toBeNull()
    await click(button('Create space'))
    expect(onCreate.mock.calls[0][2]).toBeNull()
  })

  it.each(['12', ''])('goes from a limit of "%s" to the button that creates the space with Enter, and creates nothing by itself', async (text) => {
    await open({ kind: 'folder', path: 'Art' })
    await click(button('Step 4: Daily goal'))
    const field = dialog().querySelector<HTMLInputElement>('[aria-label="New cards per day"]')!
    type(field, text)
    expect(await pressEnter(field)).toBe(true)
    expect(document.activeElement).toBe(button('Create space'))
    expect(await pressEnter(button('Create space'), { repeat: true })).toBe(true)
    expect(onCreate).not.toHaveBeenCalled()
    await click(button('Create space'))
    expect(onCreate.mock.calls[0][2]).toEqual({ newPerDay: text ? 12 : null, reviewsPerDay: null })
  })

  it('says at the step it is on when a folder cannot be made a space', async () => {
    onCreate.mockRejectedValueOnce(new Error('The settings could not be saved'))
    await open({ kind: 'folder', path: 'Art' })
    await click(button('Next'))
    await click(button('Skip and create'))
    expect(currentStep()).toBe('Step 2: Background')
    expect(alertText()).toBe('The settings could not be saved')
  })
})

describe('with a plug-in that takes part', () => {
  const folder: SpaceTarget = { kind: 'folder', path: 'Art' }
  const register = (render: PluginSpaceSetup['render'], id = 'course'): void =>
    registrationsFor('school', ['space.setup'], registry).spaceSetup({ id, title: `School ${id}`, render, onCreated: () => {} })
  const courses: PluginSpaceSetup['render'] = ({ name, value, onChange }) => (
    <>
      <p>
        {name}: {typeof value === 'number' ? value : 'none'}
      </p>
      <button onClick={() => onChange(42)}>Pick 42</button>
      <button onClick={() => onChange(undefined)}>Pick none</button>
      <input aria-label="Filter courses" />
    </>
  )
  const setups = (): SpaceSetupValues => onCreate.mock.calls[0][3]

  it('has no step for plug-ins without one', async () => {
    await open()
    expect(dialog().querySelectorAll('ol li')).toHaveLength(5)
    expect(dialog().textContent).not.toContain('Plug-ins')
  })

  it('shows its part last with the name of the space, and hands on what was chosen', async () => {
    register(courses)
    await open()
    await submitName(' Physics ')
    await click(button('Step 6: Plug-ins'))
    expect(document.activeElement?.textContent).toBe('Connect your plug-ins')
    expect(dialog().textContent).toContain('School course')
    expect(dialog().textContent).toContain('Physics: none')
    await click(button('Pick 42'))
    await click(button('Back'))
    await click(button('Next'))
    expect(dialog().textContent).toContain('Physics: 42')
    await click(button('Create space'))
    expect(setups()).toEqual({ 'school/course': 42 })
  })

  it('can be skipped', async () => {
    register(courses)
    await open()
    type(nameInput()!, 'Physics')
    await click(button('Skip and create'))
    expect(setups()).toEqual({})
  })

  it('keeps the values of several parts apart', async () => {
    register(courses)
    register(({ value, onChange }) => <button onClick={() => onChange('b')}>Other {String(value)}</button>, 'other')
    await open(folder)
    await click(button('Step 5: Plug-ins'))
    await click(button('Pick 42'))
    await click(button('Other undefined'))
    await click(button('Create space'))
    expect(setups()).toEqual({ 'school/course': 42, 'school/other': 'b' })
  })

  it('leaves Enter to the part, and creates the space with Enter on the heading only', async () => {
    register(courses)
    await open(folder)
    await click(button('Step 5: Plug-ins'))
    const heading = document.activeElement!
    const filter = dialog().querySelector<HTMLInputElement>('[aria-label="Filter courses"]')!
    expect(await pressEnter(filter)).toBe(false)
    expect(onCreate).not.toHaveBeenCalled()
    await pressEnter(heading)
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('leaves the focus and Escape to a pop-up of the plug-in, and closes with Escape otherwise', async () => {
    register(() => createPortal(<button>In a pop-up</button>, document.body))
    await open(folder)
    await click(button('Step 5: Plug-ins'))
    const popup = [...document.querySelectorAll('button')].find((b) => b.textContent === 'In a pop-up')!
    const escape = (from: Element): boolean => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      act(() => void from.dispatchEvent(event))
      return event.defaultPrevented
    }
    act(() => popup.focus())
    expect(document.activeElement).toBe(popup)
    expect(escape(popup)).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
    expect(escape(button('Create space'))).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('leaves out a part that throws and forgets its value, and still creates the space', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    register(({ value, onChange }) => {
      if (value) throw new Error('broken')
      return <button onClick={() => onChange(1)}>Break</button>
    })
    await open(folder)
    await click(button('Step 5: Plug-ins'))
    await click(button('Break'))
    expect(dialog().textContent).toContain('school failed')
    await click(button('Create space'))
    expect(setups()['school/course']).toBeUndefined()
  })

  it('goes back to the last step left when the plug-in is turned off', async () => {
    register(courses)
    await open(folder)
    await click(button('Step 5: Plug-ins'))
    act(() => registry.removePlugin('school'))
    expect(currentStep()).toBe('Step 4: Daily goal')
    await click(button('Create space'))
    expect(onCreate).toHaveBeenCalledOnce()
  })
})
