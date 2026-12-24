import { describe, expect, it } from 'vitest'
import { backgroundKey, findBackground, MAX_BACKGROUNDS, parseBackgrounds, sanitizeBackgroundGroups, tileImage } from './pluginBackgrounds'
import { readSpaceDefaults, readSpaces } from './spaces'

const hills = {
  id: 'hills',
  label: 'Hills',
  light: { background: '#e8f3ea', ink: '#1f5a3224' },
  dark: { background: '#14241a', ink: '#c8f0d41f' },
  color: 'mint',
  pattern: 'waves',
  tile: { size: 48, path: 'M0 36 Q12 20 24 36 T48 36', line: 2 }
}
const { color: _color, pattern: _pattern, tile: _tile, ...bare } = hills
const refuses = (change: Record<string, unknown>, message: string): void =>
  expect(() => parseBackgrounds([{ ...hills, ...change }]), JSON.stringify(change)).toThrow(message)

describe('parseBackgrounds', () => {
  it('reads valid backgrounds and fills in the fallback', () => {
    expect(parseBackgrounds(undefined)).toEqual([])
    expect(parseBackgrounds([hills])).toEqual([hills])
    expect(parseBackgrounds([bare])).toEqual([{ ...bare, color: 'plain', pattern: 'none' }])
  })

  it('keeps only the fields it knows', () => {
    const extra = { ...hills, css: 'x', light: { ...hills.light, image: 'url(x)' }, tile: { ...hills.tile, onload: 'x' } }
    expect(parseBackgrounds([extra])).toEqual([hills])
  })

  it('refuses a wrong list', () => {
    expect(() => parseBackgrounds({})).toThrow('plugin.json: spaceBackgrounds must be a list')
    const many = Array.from({ length: MAX_BACKGROUNDS + 1 }, (_, i) => ({ ...hills, id: `b${i}` }))
    expect(parseBackgrounds(many.slice(1))).toHaveLength(MAX_BACKGROUNDS)
    expect(() => parseBackgrounds(many)).toThrow('at most 20')
    expect(() => parseBackgrounds([hills, hills])).toThrow('lists an id twice')
  })

  it('refuses wrong ids and labels', () => {
    for (const id of ['Hills', '1a', 'a_b', 'a/b', 'a\n', '', 'a'.repeat(41), 5, undefined]) refuses({ id }, 'plugin.json: each space background needs an id')
    for (const label of ['', '  ', 'x'.repeat(41), 3, undefined]) refuses({ label }, 'plugin.json: the space background “hills” needs a label')
    expect(() => parseBackgrounds(['hills'])).toThrow('needs an id')
    expect(() => parseBackgrounds([null])).toThrow('needs an id')
  })

  it('refuses a missing mode and colors that are not hex', () => {
    const bad = ['url(x)', 'var(--bg)', 'white', '#fff', '#ffffff;', '#ffffff\n', '#ffffff}', '#gggggg', '', 5, undefined]
    for (const mode of ['light', 'dark'] as const) {
      for (const colors of [undefined, null, [], '#ffffff']) refuses({ [mode]: colors }, `needs “${mode}” with a background`)
      for (const value of [...bad, '#ffffff80']) refuses({ [mode]: { ...hills[mode], background: value } }, `needs “${mode}” with a background`)
      for (const value of bad) refuses({ [mode]: { ...hills[mode], ink: value } }, `needs “${mode}” with an ink`)
    }
  })

  it('refuses backgrounds text cannot be read on', () => {
    refuses({ light: { ...hills.light, background: '#808080' } }, 'light background that is too dark')
    refuses({ dark: { ...hills.dark, background: '#808080' } }, 'dark background that is too light')
  })

  it('refuses an ink that would cover the background', () => {
    refuses({ light: { ...hills.light, ink: '#000000' } }, 'light ink that is too strong')
    refuses({ light: { ...hills.light, ink: '#000000cc' } }, 'light ink that is too strong')
    refuses({ dark: { ...hills.dark, ink: '#ffffff' } }, 'dark ink that is too strong')
    expect(parseBackgrounds([{ ...hills, light: { ...hills.light, ink: '#b8d8c0' } }])).toHaveLength(1)
  })

  it('refuses a color or pattern the app does not have', () => {
    for (const value of ['neon', 'toString', 5, ['mint']]) refuses({ color: value }, 'needs a color from: plain')
    for (const value of ['zigzag', '', 5]) refuses({ pattern: value }, 'needs a pattern from: none')
  })

  it('refuses tiles that are more than a size, a path and a line', () => {
    for (const tile of [null, 'x', [], {}, ...[7, 241, NaN, Infinity, '48'].map((size) => ({ ...hills.tile, size }))]) refuses({ tile }, 'needs a tile size')
    const paths = ['', ' ', 'M', '0 0', 'L0 0', 'M0 0"/><script>', 'M0 0\nL1 1', 'M0 0;', 'M0 0 url(x)', `M${'0'.repeat(4000)}`, 5, undefined]
    for (const path of paths) refuses({ tile: { ...hills.tile, path } }, 'needs a tile path')
    for (const line of [0, 13, NaN, '2', null]) refuses({ tile: { ...hills.tile, line } }, 'needs a tile line')
  })
})

describe('what comes over the channel', () => {
  const group = { pluginId: 'nature', pluginName: 'Nature', backgrounds: [hills] }

  it('keeps valid groups and drops the rest', () => {
    const bad = [
      { ...group, pluginId: 'a/b' },
      { ...group, pluginId: 5 },
      { ...group, pluginName: undefined },
      { ...group, backgrounds: [] },
      { ...group, backgrounds: [{ ...hills, light: { background: 'url(x)', ink: '#000000' } }] },
      'junk',
      null
    ]
    expect(sanitizeBackgroundGroups([group, ...bad])).toEqual([group])
    for (const raw of [undefined, null, {}, 'x']) expect(sanitizeBackgroundGroups(raw)).toEqual([])
  })

  it('finds a background by the key a space keeps', () => {
    const groups = sanitizeBackgroundGroups([group])
    const key = backgroundKey('nature', 'hills')
    expect(key).toBe('plugin:nature/hills')
    expect(findBackground(groups, key)?.label).toBe('Hills')
    for (const other of [undefined, '', 'plugin:nature/gone', 'plugin:gone/hills']) expect(findBackground(groups, other)).toBeNull()
  })
})

describe('the key in a space', () => {
  const page = { color: 'mint', pattern: 'grid', groups: [] }

  it('is read with the color and pattern, also when the plug-in is gone', () => {
    const background = 'plugin:nature/hills'
    expect(readSpaces({ Math: { ...page, background } }).Math).toMatchObject({ color: 'mint', pattern: 'grid', background })
    expect(readSpaceDefaults({ color: 'mint', pattern: 'grid', background })).toMatchObject({ background })
  })

  it('is dropped when it is not one', () => {
    for (const background of ['hills', 'plugin:nature', 'plugin:nature/hills;x', 'url(x)', `plugin:nature/${'a'.repeat(200)}`, 5, null]) {
      expect(readSpaces({ Math: { ...page, background } }).Math).not.toHaveProperty('background')
      expect(readSpaceDefaults({ background })).not.toHaveProperty('background')
    }
  })
})

describe('tileImage', () => {
  const svgOf = (image: string): string => {
    const [, data] = /^url\("data:image\/svg\+xml,([^"]*)"\)$/.exec(image)!
    return decodeURIComponent(data)
  }

  it('draws lines when a line is given', () => {
    const svg = svgOf(tileImage(hills.tile, '#1f5a3280'))
    expect(svg).toContain('width="48" height="48" viewBox="0 0 48 48"')
    expect(svg).toContain(`<path d="${hills.tile.path}" fill="none" stroke="#1f5a32" stroke-width="2"`)
    expect(svg).toContain('opacity="0.502"')
  })

  it('fills the path without one, opaque for an ink without opacity', () => {
    const svg = svgOf(tileImage({ size: 20, path: 'M0 0h10v10z' }, '#1f5a32'))
    expect(svg).toContain('fill="#1f5a32" opacity="1.000"')
    expect(svg).not.toContain('stroke')
  })
})
