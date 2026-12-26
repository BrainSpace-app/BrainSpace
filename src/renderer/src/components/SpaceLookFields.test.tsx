// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginBackgroundGroup } from '../../../shared/pluginBackgrounds'
import { DEFAULT_SPACE_DEFAULTS, withLook, type Space, type SpaceDefaults, type SpaceLook } from '../../../shared/spaces'
import { DEFAULT_APPEARANCE } from '../appearance'
import { SpaceBackgroundsContext } from '../plugins/backgrounds'
import { spaceSurface } from '../spaceLook'
import { Settings } from '../views/Settings'
import { SpaceLookFields } from './SpaceLookFields'
import { SpaceSettingsDialog } from './SpaceSettingsDialog'

const PAPERS: PluginBackgroundGroup[] = [
  {
    pluginId: 'papers',
    pluginName: 'Study Papers',
    backgrounds: [
      { id: 'stars', label: 'Night stars', light: { background: '#eef0ff', ink: '#4b4fa833' }, dark: { background: '#14162e', ink: '#c9ccff40' }, color: 'lilac', pattern: 'rings' }
    ]
  }
]
const STARS = { color: 'lilac', pattern: 'rings', background: 'plugin:papers/stars' } as const

let root: Root
let host: HTMLElement
const onChange = vi.fn()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.api = new Proxy({} as typeof window.api, {
    get: (_, name: string) => (name.startsWith('on') ? () => () => {} : () => Promise.resolve(name === 'notesFolder' ? '/Notes' : null))
  })
  onChange.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const settle = (change: () => void): Promise<void> =>
  act(async () => {
    change()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

function Fields({ start }: { start: SpaceLook }) {
  const [look, setLook] = useState(start)
  return (
    <SpaceLookFields
      look={look}
      onChange={(next) => {
        onChange(next)
        setLook(next)
      }}
    />
  )
}

const show = (start: SpaceLook, groups = PAPERS): Promise<void> =>
  settle(() =>
    root.render(
      <SpaceBackgroundsContext.Provider value={groups}>
        <Fields start={start} />
      </SpaceBackgroundsContext.Provider>
    )
  )

const labelOf = (element: Element): string =>
  element.getAttribute('aria-label') ?? document.getElementById(element.getAttribute('aria-labelledby') ?? '')?.textContent ?? element.textContent
const radio = (name: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => labelOf(r) === name)!
const click = (element: HTMLElement): Promise<void> => settle(() => element.click())
const groupLabels = (): string[] => [...document.querySelectorAll('[role="radiogroup"]')].map(labelOf)
const chosen = (): string[] => [...document.querySelectorAll('[role="radio"][aria-checked="true"]')].map(labelOf)

describe('SpaceLookFields', () => {
  it('names a group for the colors, the patterns and each plug-in, and shows no plug-ins without any', async () => {
    await show({ color: 'mint', pattern: 'grid' })
    expect(groupLabels()).toEqual(['Color', 'Pattern', 'From Study Papers'])
    await show({ color: 'mint', pattern: 'grid' }, [])
    expect(groupLabels()).toEqual(['Color', 'Pattern'])
  })

  it('chooses a color, a pattern and the background of a plug-in, which a color leaves again', async () => {
    await show({ color: 'mint', pattern: 'grid' })
    expect(chosen()).toEqual(['Mint', 'Grid'])
    await click(radio('Slate'))
    expect(onChange).toHaveBeenLastCalledWith({ color: 'slate', pattern: 'grid' })
    await click(radio('Waves'))
    expect(onChange).toHaveBeenLastCalledWith({ color: 'slate', pattern: 'waves' })
    await click(radio('Night stars'))
    expect(onChange).toHaveBeenLastCalledWith(STARS)
    expect(chosen()).toEqual(['Night stars'])
    await click(radio('Rose'))
    expect(onChange).toHaveBeenLastCalledWith({ color: 'rose', pattern: 'rings' })
    expect(chosen()).toEqual(['Rose', 'Rings'])
  })

  it('keeps the choice when it is chosen again', async () => {
    await show(STARS)
    await click(radio('Night stars'))
    expect(chosen()).toEqual(['Night stars'])
    expect(onChange).not.toHaveBeenCalled()
  })

  it('moves through a group with the arrow keys', async () => {
    await show({ color: 'mint', pattern: 'grid' })
    radio('Mint').focus()
    await settle(() => void radio('Mint').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(radio('Sun'))
  })

  it('shows the color and pattern to fall back on while the plug-in is off, and lets go of it when they are chosen', async () => {
    await show(STARS, [])
    expect(chosen()).toEqual(['Lilac', 'Rings'])
    expect(host.textContent).toContain('a plug-in that is off')
    await click(radio('Lilac'))
    expect(onChange).toHaveBeenLastCalledWith({ color: 'lilac', pattern: 'rings' })
    expect(host.textContent).not.toContain('a plug-in that is off')
  })
})

it('draws the background of a plug-in, and its color and pattern once the plug-in is off', () => {
  expect(spaceSurface(STARS, PAPERS).style).toMatchObject({ '--own-light': '#eef0ff', '--own-dark': '#14162e' })
  expect(spaceSurface(STARS, [])).toEqual(spaceSurface({ color: 'lilac', pattern: 'rings' }))
})

it('gives a space the background of a plug-in in its settings, and the one of the defaults', async () => {
  const space: Space = { color: 'sky', pattern: 'dots', icon: 'Atom', groups: [] }
  const defaults: SpaceDefaults = { ...DEFAULT_SPACE_DEFAULTS, ...STARS }
  const nothing = (): void => {}
  const open = (shown: Space, startWith: SpaceDefaults): Promise<void> =>
    settle(() =>
      root.render(
        <SpaceBackgroundsContext.Provider value={PAPERS}>
          <SpaceSettingsDialog
            open path="Art" name="Art" space={shown} defaults={startWith} cards={0} due={0} favorite={false} notify={nothing} onChange={onChange} onFavorite={nothing}
            onStudy={nothing} onGraph={nothing} onForget={nothing} onUnspace={nothing} onDelete={nothing} onSyncSettings={nothing} onShowSharedDeck={nothing} onClose={nothing}
          />
        </SpaceBackgroundsContext.Provider>
      )
    )
  const useDefaults = (): Promise<void> => click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Use the defaults')!)
  await open(space, defaults)
  await click(radio('Night stars'))
  expect(onChange).toHaveBeenLastCalledWith({ ...space, ...STARS })
  onChange.mockReset()
  await useDefaults()
  expect(onChange).toHaveBeenLastCalledWith({ ...space, ...STARS })
  await open(withLook(space, STARS), DEFAULT_SPACE_DEFAULTS)
  await useDefaults()
  expect(onChange).toHaveBeenLastCalledWith(space)
})

it('sets the background of a plug-in for every new space', async () => {
  await settle(() =>
    root.render(
      <SpaceBackgroundsContext.Provider value={PAPERS}>
        <Settings
          decks={[]} appearance={DEFAULT_APPEARANCE} onChange={() => {}} onImportDeckFile={() => {}} onClose={() => {}} initialSection="spaces"
          onSpaceDefaults={onChange} reload={() => Promise.resolve()} notify={() => {}}
        />
      </SpaceBackgroundsContext.Provider>
    )
  )
  await click(radio('Night stars'))
  expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SPACE_DEFAULTS, ...STARS })
})
