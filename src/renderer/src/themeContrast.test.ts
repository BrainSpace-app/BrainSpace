import { describe, expect, it } from 'vitest'
import type { CardGraph } from '../../shared/api'
import dialogCss from '../../../plugins/dialog/src/dialog.module.css?raw'
import { ACCENTS, textOnAccent } from './appearance'
import buttonCss from './css/button.module.css?raw'
import cardHistoryCss from './css/CardHistory.module.css?raw'
import cardTypesCss from './css/CardTypes.module.css?raw'
import type { DrawContext } from './graph/scene'
import { mapScene } from './graph/mapScene'
import { layoutGraph } from './graphLayout'
import stylesCss from './styles.css?raw'
import themeCss from './theme.css?raw'
import { THEMES } from './themes'

type Rgb = [number, number, number]
type Variables = Record<string, string>

const css = `${themeCss}\n${stylesCss}`.replaceAll('\r\n', '\n')

const variablesOf = (selector: RegExp): Variables =>
  Object.fromEntries([...css.matchAll(selector)].flatMap(([, block]) => [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value])))

const light = variablesOf(/^:root \{([^}]*)\}/gm)
const dark = { ...light, ...variablesOf(/^:root\[data-theme='dark'\] \{([^}]*)\}/gm) }
const systemDark = { ...light, ...variablesOf(/^@media \(prefers-color-scheme: dark\) \{\n {2}:root:not\(\[data-theme='light'\]\) \{([^}]*)\}/gm) }
const modes = [
  ['light', light],
  ['dark', dark]
] as const

const hex = (color: string): Rgb => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as Rgb

function resolve(variables: Variables, name: string): Rgb {
  const value = variables[name]
  const reference = /^var\((--[\w-]+)\)$/.exec(value)
  if (reference) return resolve(variables, reference[1])
  expect(value, name).toMatch(/^#[0-9a-f]{6}$/i)
  return hex(value)
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((part) => {
    const v = part / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const mix = (over: Rgb, under: Rgb, share: number): Rgb => over.map((part, i) => part * share + under[i] * (1 - share)) as Rgb

function hslToRgb(h: number, s: number, l: number): Rgb {
  const reach = s * Math.min(l, 1 - l)
  return [0, 8, 4].map((offset) => {
    const k = (offset + h / 30) % 12
    return 255 * (l - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }) as Rgb
}

function textColor(file: string, rule: string): string {
  const block = file.split(`\n${rule} {`)[1].split('}')[0]
  return /(?:^|[\s;])color:\s*var\((--[\w-]+)\)/.exec(block)![1]
}

const paint = (color: string, under: Rgb): Rgb => {
  const rgb = /^rgba?\((\d+),? (\d+),? (\d+)(?: \/|,) ([\d.]+)\)$/.exec(color)
  if (rgb) return mix([Number(rgb[1]), Number(rgb[2]), Number(rgb[3])], under, Number(rgb[4]))
  const [, h, s, l, alpha] = /^hsla?\(([\d.]+),? ([\d.]+)%,? ([\d.]+)%(?: \/|,) ([\d.]+)\)$/.exec(color)!
  return mix(hslToRgb(Number(h), Number(s) / 100, Number(l) / 100), under, Number(alpha))
}

it('gives the dark setting and the system dark mode the same colors', () => {
  expect(systemDark).toEqual(dark)
})

describe.each(modes)('text contrast in the %s theme', (mode, variables) => {
  it.each([
    ['a rating in the dialog', dialogCss, '.grade'],
    ['a destructive button', buttonCss, '.variant-destructive'],
    ['the tick of a right answer', cardTypesCss, '.tick']
  ])('reads on every rating color: %s', (_, file, rule) => {
    const name = textColor(file, rule)
    expect(name).toBe('--on-rating')
    for (const rating of ['--again', '--hard', '--good', '--easy']) expect(contrast(resolve(variables, name), resolve(variables, rating)), rating).toBeGreaterThanOrEqual(4.5)
  })

  it('reads for the link to the card history', () => {
    const name = textColor(cardHistoryCss, '.toggle')
    expect(contrast(resolve(variables, name), resolve(variables, '--surface'))).toBeGreaterThanOrEqual(4.5)
  })

  it('reads on every tag, also while hovered', () => {
    for (const tag of ['--tag-0', '--tag-1', '--tag-2', '--tag-3', '--tag-4', '--tag-5', '--again']) {
      const color = resolve(variables, tag)
      const text = mix(color, resolve(variables, '--text'), 0.55)
      for (const under of ['--surface', '--surface-2-base', '--bg-base']) {
        for (const share of [0.13, 0.24]) expect(contrast(text, mix(color, resolve(variables, under), share)), `${tag} on ${under}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('reads for the open sidebar entry and the space in the breadcrumbs, with the accent of every preset', () => {
    const [, share] = /--accent-soft: color-mix\(in srgb, var\(--accent\) (\d+)%/.exec(css)!
    const [, ink] = /--accent-on-soft: color-mix\(in srgb, var\(--accent\) (\d+)%, var\(--text\)\)/.exec(css)!
    const backgrounds = ['--surface', '--bg-base', '--space-sky', '--space-mint', '--space-sun', '--space-peach', '--space-lilac']
    for (const theme of THEMES) {
      const accent = hex(theme[mode])
      const text = mix(accent, resolve(variables, '--text'), Number(ink) / 100)
      for (const under of backgrounds) expect(contrast(text, mix(accent, resolve(variables, under), Number(share) / 100)), `${theme.name} on ${under}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('reads on the accent of every preset', () => {
    for (const theme of THEMES) expect(contrast(resolve(variables, '--accent-text'), hex(theme[mode])), theme.name).toBeGreaterThanOrEqual(4.5)
  })
})

it('reads on every custom accent', () => {
  const inks = { '': '#ffffff', 'dark-text': '#171821', 'black-text': '#000000' }
  for (const [label, color] of ACCENTS) if (color) expect(contrast(hex(inks[textOnAccent(color)]), hex(color)), label).toBeGreaterThanOrEqual(4.5)
})

function twoTopics(): CardGraph {
  const cards = [0, 1].flatMap((topic) => Array.from({ length: 5 }, (_, i) => ({ topic, id: topic * 100 + i + 1 })))
  return {
    nodes: cards.map(({ topic, id }) => ({ kind: 'card', key: `card:${id}`, id, deckId: 1, label: `card ${id}`, topic })),
    edges: [
      ...Array.from({ length: 5 }, (_, i) => ({ source: `card:${i + 1}`, target: `card:${i + 101}`, similarity: 1 })),
      ...[0, 1].flatMap((topic) => Array.from({ length: 4 }, (_, i) => ({ source: `card:${topic * 100 + i + 1}`, target: `card:${topic * 100 + i + 2}`, similarity: 1 })))
    ],
    topics: [
      { id: 0, words: ['alpha'], size: 5, group: null },
      { id: 1, words: ['beta'], size: 5, group: null }
    ],
    groups: []
  }
}

function drawnColors(variables: Variables, k: number): { strokes: string[]; fills: string[] } {
  const strokes: string[] = []
  const fills: string[] = []
  const state = { strokeStyle: '', fillStyle: '' }
  const ctx = new Proxy(state, {
    get(target, name) {
      if (name === 'stroke') return () => strokes.push(target.strokeStyle)
      if (name === 'fill') return () => fills.push(target.fillStyle)
      if (name === 'measureText') return () => ({ width: 10 })
      return name in target ? target[name as keyof typeof target] : () => undefined
    }
  }) as unknown as CanvasRenderingContext2D
  const graph = twoTopics()
  const everything = { left: -1e6, right: 1e6, top: -1e6, bottom: 1e6 }
  const theme: DrawContext['theme'] = { text: '', halo: '', font: '', value: (name) => variables[name] ?? '' }
  mapScene(layoutGraph(graph), graph, { bundled: () => true, strengths: () => null }).draw({
    ctx,
    size: { width: 800, height: 600 },
    camera: { x: 0, y: 0, k },
    seen: everything,
    viewSize: 600,
    ratio: 1,
    theme,
    focus: null
  })
  return { strokes, fills }
}

describe('the map of the card graph', () => {
  const background = resolve(dark, '--bg-base')
  const strongest = (colors: string[], under: Rgb): number => Math.max(...colors.map((color) => contrast(paint(color, under), under)))

  it.each([
    ['strands between closed topics', 0.05],
    ['links between open topics', 20]
  ])('shows the strongest %s on the dark background', (_, k) => {
    const { strokes } = drawnColors(dark, k)
    expect(strokes.length).toBeGreaterThan(0)
    expect(strongest(strokes, background)).toBeGreaterThanOrEqual(3)
  })

  it('shows topics of any hue on the dark background', () => {
    const { fills } = drawnColors(dark, 0.05)
    expect(fills.length).toBeGreaterThan(0)
    for (const fill of fills) {
      for (let hue = 0; hue < 360; hue += 5) expect(contrast(paint(fill.replace(/\([\d.]+/, `(${hue}`), background), background), `hue ${hue}`).toBeGreaterThanOrEqual(3)
    }
  })
})
