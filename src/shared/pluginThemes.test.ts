import { describe, expect, it } from 'vitest'
import { findTheme, parseThemes, pluginThemeKey, sanitizeThemeGroups, themeVariables } from './pluginThemes'

const night = { id: 'night', label: 'Night', dark: { '--bg-base': '#101820', '--accent': 'hsl(48 100% 50%)' } }

describe('parseThemes', () => {
  it('reads valid themes, with one or both modes', () => {
    expect(parseThemes(undefined)).toEqual([])
    const both = { id: 'both', label: 'Both', light: { '--radius': '8px', '--text': '#abc' }, dark: { '--muted': 'rgba(1, 2, 3, 0.5)' } }
    expect(parseThemes([night, both])).toEqual([night, both])
  })

  it('refuses a key that is not one of the app’s variables', () => {
    for (const key of ['--bg', '--font-size', 'color', '--shadow', '__proto__'])
      expect(() => parseThemes([{ id: 'x', label: 'X', light: { [key]: '#fff' } }]), key).toThrow('cannot set')
  })

  it('refuses values that are not plain colors or lengths', () => {
    const bad = ['url(http://x/y.png)', 'var(--text)', 'red; color: blue', '#fff}', 'rgb(1 2 3)\\', 'red', '#12345', 'rgb(a b c)', `#${'a'.repeat(100)}`, '', 5, null]
    for (const value of bad) expect(() => parseThemes([{ id: 'x', label: 'X', light: { '--accent': value } }]), String(value)).toThrow('not a color')
    for (const value of ['10', '1vh', 'calc(1px)', '-', 'url(x)', '1px;']) expect(() => parseThemes([{ id: 'x', label: 'X', dark: { '--radius': value } }]), value).toThrow('not a length')
    expect(() => parseThemes([{ id: 'x', label: 'X', dark: { '--radius': '#fff' } }])).toThrow('not a length')
    expect(() => parseThemes([{ id: 'x', label: 'X', dark: { '--accent': '4px' } }])).toThrow('not a color')
  })

  it('limits ids, labels, counts and entries', () => {
    expect(() => parseThemes('x')).toThrow('must be a list')
    expect(() => parseThemes([{ id: 'x', label: 'X' }])).toThrow('light colors, dark colors, or both')
    for (const id of ['Night', '1a', 'a_b', '', 'a'.repeat(41), 5]) expect(() => parseThemes([{ ...night, id }])).toThrow('needs an id')
    for (const label of ['', 'x'.repeat(61), 3]) expect(() => parseThemes([{ ...night, label }])).toThrow('needs a label')
    const many = Array.from({ length: 11 }, (_, i) => ({ ...night, id: `t${i}` }))
    expect(parseThemes(many.slice(0, 10))).toHaveLength(10)
    expect(() => parseThemes(many)).toThrow('at most 10')
    expect(() => parseThemes([night, night])).toThrow('lists an id twice')
    expect(() => parseThemes([{ ...night, dark: ['--text'] }])).toThrow('must be an object')
    const sixtyOne = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`--v${i}`, '#fff']))
    expect(() => parseThemes([{ ...night, dark: sixtyOne }])).toThrow('at most 60')
  })
})

describe('what comes over the channel', () => {
  it('keeps what is valid and drops the rest', () => {
    const groups = sanitizeThemeGroups([
      { pluginId: 'a', pluginName: 'A', themes: [night, { id: 'bad', label: 'Bad', dark: { '--accent': 'url(x)' } }, night] },
      { pluginId: 'b', pluginName: 'B', themes: [{ id: 'bad', label: 'Bad', dark: { '--x': '#fff' } }] },
      { pluginId: 5, themes: [] },
      'junk'
    ])
    expect(groups).toEqual([{ pluginId: 'a', pluginName: 'A', themes: [night] }])
    expect(sanitizeThemeGroups(undefined)).toEqual([])
  })

  it('finds a theme by the stored key and gives the variables of the mode', () => {
    const groups = sanitizeThemeGroups([{ pluginId: 'a', pluginName: 'A', themes: [night] }])
    const theme = findTheme(groups, pluginThemeKey('a', 'night'))
    expect(theme?.label).toBe('Night')
    expect(findTheme(groups, 'plugin:a/gone')).toBeNull()
    expect(findTheme(groups, 'plugin:gone/night')).toBeNull()
    expect(findTheme(groups, null)).toBeNull()
    expect(themeVariables(theme, 'dark')).toEqual(night.dark)
    expect(themeVariables(theme, 'light')).toEqual({})
    expect(themeVariables(null, 'dark')).toEqual({})
  })
})
