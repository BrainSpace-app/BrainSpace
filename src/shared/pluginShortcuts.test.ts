import { describe, expect, it } from 'vitest'
import { coreAccelerators } from './shortcuts'
import { acceptedShortcuts, menuItemKey, normalizeAccelerator } from './pluginShortcuts'

describe('normalizeAccelerator', () => {
  it('writes the form the app uses, whatever the case, order and alias', () => {
    expect(normalizeAccelerator('CommandOrControl+Shift+T')).toBe('CommandOrControl+Shift+T')
    expect(normalizeAccelerator('shift+ctrl+t')).toBe('CommandOrControl+Shift+T')
    expect(normalizeAccelerator('Cmd+T')).toBe('CommandOrControl+T')
    expect(normalizeAccelerator('CmdOrCtrl+t')).toBe('CommandOrControl+T')
    expect(normalizeAccelerator('Control+f5')).toBe('CommandOrControl+F5')
    expect(normalizeAccelerator('ctrl+,')).toBe('CommandOrControl+,')
  })

  it('refuses what is not modifiers and one key, or has no CommandOrControl, and Alt and Option, which AltGr and the Mac’s Option use to type', () => {
    for (const bad of ['', 'T', 'Shift+T', 'Ctrl', 'Ctrl+', 'Ctrl+TT', 'Ctrl+F13', 'Ctrl+Ctrl+T', 'Cmd+Control+T', 'Hyper+T', 'Ctrl+Shift+Alt+', 'Alt+T', 'Option+Shift+T', 'Alt+Shift+T', 'Ctrl+Alt+Q', 'Cmd+Option+T', 'Control+Alt+f5']) {
      expect(normalizeAccelerator(bad), bad).toBeNull()
    }
  })
})

describe('acceptedShortcuts', () => {
  const plugin = (id: string, shortcuts: (string | undefined)[], live = true) => ({
    id,
    live,
    items: shortcuts.map((shortcut, i) => ({ id: `i${i}`, shortcut }))
  })
  const of = (...plugins: ReturnType<typeof plugin>[]): Record<string, string> => Object.fromEntries(acceptedShortcuts(plugins))

  it('keeps a shortcut that nothing else uses, in its normal form, and leaves items without one out', () => {
    expect(of(plugin('a', ['ctrl+shift+t', undefined]))).toEqual({ [menuItemKey('a', 'i0')]: 'CommandOrControl+Shift+T' })
  })

  it('refuses the core’s shortcuts, in any spelling, those of the spaces among them', () => {
    expect(coreAccelerators()).toEqual(expect.arrayContaining(['CommandOrControl+Shift+J', 'CommandOrControl+Shift+H']))
    expect(of(plugin('a', ['CommandOrControl+N', 'Ctrl+n', 'Cmd+Shift+N', 'Ctrl+Alt+I', 'Cmd+K', 'Ctrl+W', 'Cmd+C', 'Cmd+Option+Shift+V', 'Cmd+Shift+J', 'Ctrl+Shift+H']))).toEqual({})
    expect(of(plugin('a', ['Ctrl+Shift+M']))).toEqual({ [menuItemKey('a', 'i0')]: 'CommandOrControl+Shift+M' })
  })

  it('lets the first plug-in by id win, whatever the order of the list', () => {
    const first = of(plugin('a', ['Ctrl+Shift+T']), plugin('b', ['cmd+shift+t']))
    const second = of(plugin('b', ['cmd+shift+t']), plugin('a', ['Ctrl+Shift+T']))
    expect(first).toEqual({ [menuItemKey('a', 'i0')]: 'CommandOrControl+Shift+T' })
    expect(second).toEqual(first)
  })

  it('lets a plug-in that is live win over one that is not', () => {
    expect(of(plugin('a', ['Ctrl+Shift+T'], false), plugin('b', ['Ctrl+Shift+T']))).toEqual({ [menuItemKey('b', 'i0')]: 'CommandOrControl+Shift+T' })
  })

  it('refuses the second use inside one plug-in, and shortcuts that are not valid', () => {
    expect(of(plugin('a', ['Ctrl+Shift+T', 'Cmd+Shift+t', 'T']))).toEqual({ [menuItemKey('a', 'i0')]: 'CommandOrControl+Shift+T' })
  })
})
