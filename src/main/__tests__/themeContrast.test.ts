import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEME_VARIABLES } from '../../shared/pluginThemes'

type Vars = Record<string, string>
type Rgba = [number, number, number, number]

const MIN_TEXT_CONTRAST = 4.5
const SURFACES = ['--bg', '--surface', '--surface-2']
const TEXT_ON_SURFACES = ['--text', '--muted', '--new', '--learning', '--review', '--again', '--hard', '--good', '--easy']
const ACCENT_HOVER = 'color-mix(in srgb, var(--accent) 92%, var(--accent-hover-mix))'

const TEXT_PAIRS: [text: string, background: string][] = [
  ...TEXT_ON_SURFACES.flatMap((text) => SURFACES.map((surface): [string, string] => [`var(${text})`, `var(${surface})`])),
  ['var(--accent-text)', 'var(--accent)'],
  ['var(--accent-text)', ACCENT_HOVER],
  ...['--again', '--hard', '--good', '--easy'].map((rating): [string, string] => ['var(--on-rating)', `var(${rating})`])
]

function rules(css: string): [selector: string, vars: Vars][] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [
    selector.trim(),
    Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
  ])
}

function themeVars(css: string): Record<'light' | 'dark', Vars> {
  const of = (selector: string): Vars => rules(css).filter(([s]) => s === selector).reduce<Vars>((all, [, vars]) => ({ ...all, ...vars }), {})
  const light = { ...of(':root'), ...of(':root, :root[data-theme]'), ...of(":root[data-theme='light']") }
  return { light, dark: { ...light, ...of(":root[data-theme='dark']") } }
}

function hex(value: string): Rgba {
  const digits = value.slice(1)
  const full = digits.length <= 4 ? [...digits].map((d) => d + d).join('') : digits
  const [r, g, b, a] = [0, 2, 4, 6].map((at) => parseInt(full.slice(at, at + 2) || 'ff', 16) / 255)
  return [r, g, b, a]
}

function resolve(value: string, vars: Vars): Rgba {
  const v = value.trim()
  const ref = /^var\((--[\w-]+)\)$/.exec(v)
  if (ref) {
    if (!(ref[1] in vars)) throw new Error(`theme.css does not define ${ref[1]}`)
    return resolve(vars[ref[1]], vars)
  }
  if (v.startsWith('#')) return hex(v)
  if (v === 'transparent') return [0, 0, 0, 0]
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%,\s*(.+)\)$/.exec(v)
  if (!mix) throw new Error(`the contrast check cannot read the color “${v}”`)
  const [first, second, share] = [resolve(mix[1], vars), resolve(mix[3], vars), Number(mix[2]) / 100]
  return first.map((channel, i) => channel * share + second[i] * (1 - share)) as Rgba
}

function luminance([r, g, b]: Rgba): number {
  const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(text: Rgba, background: Rgba): number {
  const [lighter, darker] = [luminance(text), luminance(background)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

function contrastFailures(css: string): string[] {
  return Object.entries(themeVars(css)).flatMap(([mode, vars]) =>
    TEXT_PAIRS.flatMap(([text, background]) => {
      try {
        const ratio = contrast(resolve(text, vars), resolve(background, vars))
        return ratio < MIN_TEXT_CONTRAST ? [`${mode}: ${text} on ${background} is ${ratio.toFixed(2)}:1, under ${MIN_TEXT_CONTRAST}:1`] : []
      } catch (e) {
        return [`${mode}: ${text} on ${background}: ${(e as Error).message}`]
      }
    })
  )
}

interface Sources {
  themeable: boolean
  fixed: string[]
}

function fixedSources(value: string, vars: Vars, seen = new Set<string>()): Sources {
  const sources: Sources = { themeable: false, fixed: [] }
  for (const [, name] of value.matchAll(/var\((--[\w-]+)\)/g)) {
    if (name in THEME_VARIABLES) sources.themeable = true
    else if (!seen.has(name)) {
      seen.add(name)
      const inner = vars[name] ?? ''
      if (!inner.includes('var(')) sources.fixed.push(name)
      else {
        const deeper = fixedSources(inner, vars, seen)
        sources.themeable ||= deeper.themeable
        sources.fixed.push(...deeper.fixed)
      }
    }
  }
  return sources
}

function pluginThemeGaps(css: string): string[] {
  const { light } = themeVars(css)
  return TEXT_PAIRS.flatMap(([text, background]) => {
    const sides = [fixedSources(text, light), fixedSources(background, light)]
    if (!sides.some((side) => side.themeable)) return []
    return sides
      .flatMap((side) => side.fixed)
      .map((name) => `${text} on ${background}: a plug-in theme can change one side but not ${name}; add ${name} to THEME_VARIABLES in src/shared/pluginThemes.ts`)
  })
}

const themeCss = readFileSync(join(import.meta.dirname, '..', '..', 'renderer', 'src', 'theme.css'), 'utf8')

describe('theme.css', () => {
  it('keeps text at 4.5:1 on what it sits on, in the light and the dark theme', () => {
    expect(contrastFailures(themeCss)).toEqual([])
  })

  it('lets a plug-in theme set both colors of a text pair when it can set one of them', () => {
    expect(pluginThemeGaps(themeCss)).toEqual([])
  })
})
