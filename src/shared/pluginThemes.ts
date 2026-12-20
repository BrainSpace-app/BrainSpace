// Colour themes a plug-in offers in its manifest. They are plain data: the main process checks them when it reads the
// manifest and the window checks them again before it sets them as CSS custom properties.

/** The custom properties of src/renderer/src/styles.css a theme may set, and what kind of value each takes. */
export const THEME_VARIABLES = {
  '--bg-base': 'color',
  '--surface': 'color',
  '--surface-2-base': 'color',
  '--text': 'color',
  '--muted': 'color',
  '--border-base': 'color',
  '--accent': 'color',
  '--accent-text': 'color',
  '--accent-hover-mix': 'color',
  '--new': 'color',
  '--learning': 'color',
  '--review': 'color',
  '--again': 'color',
  '--hard': 'color',
  '--good': 'color',
  '--easy': 'color',
  '--on-rating': 'color',
  '--radius': 'length'
} as const satisfies Record<string, 'color' | 'length'>

export type ThemeVariable = keyof typeof THEME_VARIABLES
export type ThemeColors = Partial<Record<ThemeVariable, string>>

export interface PluginTheme {
  id: string
  label: string
  light?: ThemeColors
  dark?: ThemeColors
}

/** The themes of one live plug-in, as the window gets them. */
export interface PluginThemeGroup {
  pluginId: string
  pluginName: string
  themes: PluginTheme[]
}

export const THEME_ID = /^[a-z][a-z0-9-]{0,39}$/
export const MAX_THEMES = 10
export const MAX_THEME_ENTRIES = 60
export const MAX_THEME_LABEL = 60
const MAX_VALUE = 80

const NUMBER = String.raw`-?\d+(?:\.\d+)?`
const PART = String.raw`${NUMBER}(?:%|deg)?`
const FUNCTION_COLOR = new RegExp(String.raw`^(?:rgb|hsl)a?\(\s*${PART}(?:\s*,\s*|\s+)${PART}(?:\s*,\s*|\s+)${PART}(?:\s*[,/]\s*${PART})?\s*\)$`)
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const LENGTH = /^(?:0|\d+(?:\.\d+)?(?:px|rem|em))$/

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const isThemeVariable = (name: string): name is ThemeVariable => Object.hasOwn(THEME_VARIABLES, name)

export function isThemeValue(name: ThemeVariable, value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_VALUE) return false
  return THEME_VARIABLES[name] === 'length' ? LENGTH.test(value) : HEX_COLOR.test(value) || FUNCTION_COLOR.test(value)
}

function parseColors(raw: unknown, themeId: string, mode: 'light' | 'dark'): ThemeColors {
  if (!isObject(raw)) throw new Error(`the “${mode}” colors of the theme “${themeId}” must be an object of variables`)
  const entries = Object.entries(raw)
  if (entries.length > MAX_THEME_ENTRIES) throw new Error(`the “${mode}” colors of the theme “${themeId}” may set at most ${MAX_THEME_ENTRIES} variables`)
  const colors: ThemeColors = {}
  for (const [name, value] of entries) {
    if (!isThemeVariable(name)) throw new Error(`the theme “${themeId}” cannot set “${name}”`)
    if (!isThemeValue(name, value)) throw new Error(`the theme “${themeId}” gives “${name}” a value that is not ${THEME_VARIABLES[name] === 'length' ? 'a length like 0.5rem or 8px' : 'a color like #1a2b3c or rgb(20 30 40)'}`)
    colors[name] = value
  }
  return colors
}

/** One theme, or an error saying what is wrong with it. */
export function parseTheme(raw: unknown): PluginTheme {
  if (!isObject(raw) || typeof raw.id !== 'string' || !THEME_ID.test(raw.id)) {
    throw new Error('each theme needs an id (a-z, 0-9 and -, starting with a letter, at most 40 characters)')
  }
  if (typeof raw.label !== 'string' || !raw.label || raw.label.length > MAX_THEME_LABEL) {
    throw new Error(`the theme “${raw.id}” needs a label of at most ${MAX_THEME_LABEL} characters`)
  }
  if (raw.light === undefined && raw.dark === undefined) throw new Error(`the theme “${raw.id}” needs light colors, dark colors, or both`)
  const theme: PluginTheme = { id: raw.id, label: raw.label }
  if (raw.light !== undefined) theme.light = parseColors(raw.light, raw.id, 'light')
  if (raw.dark !== undefined) theme.dark = parseColors(raw.dark, raw.id, 'dark')
  return theme
}

/** The themes of a manifest's `themes`; an error for the first that is wrong. */
export function parseThemes(raw: unknown): PluginTheme[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('plugin.json: themes must be a list')
  if (raw.length > MAX_THEMES) throw new Error(`plugin.json: themes may list at most ${MAX_THEMES} themes`)
  const themes = raw.map((item) => {
    try {
      return parseTheme(item)
    } catch (e) {
      throw new Error(`plugin.json: ${(e as Error).message}`, { cause: e })
    }
  })
  if (new Set(themes.map((t) => t.id)).size !== themes.length) throw new Error('plugin.json: themes lists an id twice')
  return themes
}

/** What arrived over the channel, with every group or theme that does not pass the checks left out. */
export function sanitizeThemeGroups(raw: unknown): PluginThemeGroup[] {
  if (!Array.isArray(raw)) return []
  const groups: PluginThemeGroup[] = []
  for (const group of raw) {
    if (!isObject(group) || typeof group.pluginId !== 'string' || typeof group.pluginName !== 'string' || !Array.isArray(group.themes)) continue
    const themes: PluginTheme[] = []
    for (const item of group.themes.slice(0, MAX_THEMES)) {
      try {
        const theme = parseTheme(item)
        if (!themes.some((t) => t.id === theme.id)) themes.push(theme)
      } catch {
        // left out
      }
    }
    if (themes.length) groups.push({ pluginId: group.pluginId, pluginName: group.pluginName, themes })
  }
  return groups
}

/** The value stored in the appearance setting for a theme. */
export const pluginThemeKey = (pluginId: string, themeId: string): string => `plugin:${pluginId}/${themeId}`

export function findTheme(groups: readonly PluginThemeGroup[], key: string | null): PluginTheme | null {
  if (!key) return null
  for (const group of groups) {
    for (const theme of group.themes) if (pluginThemeKey(group.pluginId, theme.id) === key) return theme
  }
  return null
}

/** The variables a theme sets while the scheme is `scheme`; a theme without that mode sets none. */
export const themeVariables = (theme: PluginTheme | null, scheme: 'light' | 'dark'): ThemeColors => (theme && theme[scheme]) || {}
