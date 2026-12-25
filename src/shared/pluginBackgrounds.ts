import { SPACE_COLORS, SPACE_PATTERNS, type SpaceColor, type SpacePattern } from './spaces'

export interface BackgroundColors {
  background: string
  ink: string
}

export interface BackgroundTile {
  size: number
  path: string
  line?: number
}

export interface PluginBackground {
  id: string
  label: string
  light: BackgroundColors
  dark: BackgroundColors
  color: SpaceColor
  pattern: SpacePattern
  tile?: BackgroundTile
}

export interface PluginBackgroundGroup {
  pluginId: string
  pluginName: string
  backgrounds: PluginBackground[]
}

export const MAX_BACKGROUNDS = 20
const MAX_LABEL = 40
const MAX_PATH = 4000
const ID = /^[a-z][a-z0-9-]{0,39}$/
const OPAQUE = /^#[0-9a-fA-F]{6}$/
const INK = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const PATH = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.+-]+$/
const LIGHT_FROM = 0.6
const DARK_TO = 0.12
const LIGHT_INK_FROM = 0.25
const DARK_INK_TO = 0.15

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isBetween = (v: unknown, from: number, to: number): v is number => typeof v === 'number' && v >= from && v <= to

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((channel) => {
    const part = channel / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const channels = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const opacityOf = (ink: string): number => (ink.length === 9 ? parseInt(ink.slice(7), 16) / 255 : 1)

function inkOn(background: string, ink: string): number {
  const under = channels(background)
  const opacity = opacityOf(ink)
  return luminance(channels(ink).map((part, i) => part * opacity + under[i] * (1 - opacity)))
}

function parseColors(raw: unknown, name: string, mode: 'light' | 'dark'): BackgroundColors {
  if (!isObject(raw) || typeof raw.background !== 'string' || !OPAQUE.test(raw.background)) {
    throw new Error(`${name} needs “${mode}” with a background like #e6f0ff`)
  }
  if (typeof raw.ink !== 'string' || !INK.test(raw.ink)) throw new Error(`${name} needs “${mode}” with an ink like #1b1f2a1f`)
  const light = luminance(channels(raw.background))
  if (mode === 'light' ? light < LIGHT_FROM : light > DARK_TO) {
    throw new Error(`${name} has a ${mode} background that is too ${mode === 'light' ? 'dark' : 'light'} to read text on`)
  }
  const pattern = inkOn(raw.background, raw.ink)
  if (mode === 'light' ? pattern < LIGHT_INK_FROM : pattern > DARK_INK_TO) {
    throw new Error(`${name} has a ${mode} ink that is too strong to read text on; give it an opacity, like #1b1f2a1f`)
  }
  return { background: raw.background, ink: raw.ink }
}

function parseTile(raw: unknown, name: string): BackgroundTile {
  if (!isObject(raw) || !isBetween(raw.size, 8, 240)) throw new Error(`${name} needs a tile size from 8 to 240`)
  if (typeof raw.path !== 'string' || raw.path.length > MAX_PATH || !PATH.test(raw.path)) {
    throw new Error(`${name} needs a tile path: the d of an SVG path, starting with M, at most ${MAX_PATH} characters`)
  }
  if (raw.line !== undefined && !isBetween(raw.line, 0.25, 12)) throw new Error(`${name} needs a tile line from 0.25 to 12`)
  return { size: raw.size, path: raw.path, ...(raw.line !== undefined && { line: raw.line }) }
}

export function parseBackground(raw: unknown): PluginBackground {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) {
    throw new Error('each space background needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
  }
  const name = `the space background “${raw.id}”`
  if (typeof raw.label !== 'string' || !raw.label.trim() || raw.label.length > MAX_LABEL) {
    throw new Error(`${name} needs a label of at most ${MAX_LABEL} characters`)
  }
  const color = raw.color ?? 'plain'
  const pattern = raw.pattern ?? 'none'
  if (!SPACE_COLORS.includes(color as SpaceColor)) throw new Error(`${name} needs a color from: ${SPACE_COLORS.join(', ')}`)
  if (!SPACE_PATTERNS.includes(pattern as SpacePattern)) throw new Error(`${name} needs a pattern from: ${SPACE_PATTERNS.join(', ')}`)
  return {
    id: raw.id,
    label: raw.label,
    light: parseColors(raw.light, name, 'light'),
    dark: parseColors(raw.dark, name, 'dark'),
    color: color as SpaceColor,
    pattern: pattern as SpacePattern,
    ...(raw.tile !== undefined && { tile: parseTile(raw.tile, name) })
  }
}

export function parseBackgrounds(raw: unknown): PluginBackground[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('plugin.json: spaceBackgrounds must be a list')
  if (raw.length > MAX_BACKGROUNDS) throw new Error(`plugin.json: spaceBackgrounds may list at most ${MAX_BACKGROUNDS} backgrounds`)
  const backgrounds = raw.map((item) => {
    try {
      return parseBackground(item)
    } catch (e) {
      throw new Error(`plugin.json: ${(e as Error).message}`, { cause: e })
    }
  })
  if (new Set(backgrounds.map((b) => b.id)).size !== backgrounds.length) throw new Error('plugin.json: spaceBackgrounds lists an id twice')
  return backgrounds
}

export function sanitizeBackgroundGroups(raw: unknown): PluginBackgroundGroup[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((group: unknown): PluginBackgroundGroup[] => {
    if (!isObject(group) || typeof group.pluginId !== 'string' || !PLUGIN_ID.test(group.pluginId) || typeof group.pluginName !== 'string') return []
    try {
      const backgrounds = parseBackgrounds(group.backgrounds)
      return backgrounds.length ? [{ pluginId: group.pluginId, pluginName: group.pluginName, backgrounds }] : []
    } catch {
      return []
    }
  })
}

export const backgroundKey = (pluginId: string, id: string): string => `plugin:${pluginId}/${id}`

export function findBackground(groups: readonly PluginBackgroundGroup[], key: string | undefined): PluginBackground | null {
  if (!key) return null
  for (const group of groups) {
    for (const background of group.backgrounds) if (backgroundKey(group.pluginId, background.id) === key) return background
  }
  return null
}

export function tileImage({ size, path, line }: BackgroundTile, ink: string): string {
  const color = ink.slice(0, 7)
  const opacity = opacityOf(ink).toFixed(3)
  const paint = line === undefined ? `fill="${color}"` : `fill="none" stroke="${color}" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round"`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><path d="${path}" ${paint} opacity="${opacity}"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
