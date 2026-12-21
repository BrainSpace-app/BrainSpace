import { useEffect, useLayoutEffect, useState } from 'react'
import { findTheme, themeVariables, type PluginThemeGroup } from '../../shared/pluginThemes'
import { applyThemeVariables, usePluginThemes } from './plugins/themes'
import { selectedTheme } from './themes'
import { useSetting } from './settings'

/** How the app looks. Stored in the database with the other settings. */
export interface Appearance {
  theme: 'system' | 'light' | 'dark'
  /** A color theme from a plug-in, `plugin:<plug-in id>/<theme id>`, or null. */
  pluginTheme: string | null
  /** Tint mixed into the background, or null for the plain background. */
  background: string | null
  accent: string | null
  sidebarSide: 'left' | 'right'
  /** In pixels; the sidebar's edge can be dragged. */
  sidebarWidth: number
  sidebarHidden: boolean
  density: 'comfortable' | 'compact'
  /** Dashboard content: centered column or the full window width. */
  width: 'centered' | 'full'
  subdecks: 'grid' | 'list'
  /** 'reduce' turns off animations and transitions; 'system' leaves them to the system's Reduce motion. */
  motion: 'system' | 'reduce'
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'system',
  pluginTheme: null,
  background: null,
  accent: null,
  sidebarSide: 'left',
  sidebarWidth: 264,
  sidebarHidden: false,
  density: 'comfortable',
  width: 'centered',
  subdecks: 'grid',
  motion: 'system'
}

export const BACKGROUNDS: [label: string, color: string | null][] = [
  ['Plain', null],
  ['Sand', '#e0a458'],
  ['Rose', '#e86a92'],
  ['Lavender', '#9b7be8'],
  ['Sky', '#4a9be8'],
  ['Mint', '#3fbf8f'],
  ['Slate', '#64748b']
]

export const ACCENTS: [label: string, color: string | null][] = [
  ['Tangerine', null],
  ['Indigo', '#5b5bf0'],
  ['Blue', '#2f7cf6'],
  ['Teal', '#0d9488'],
  ['Green', '#16a34a'],
  ['Orange', '#ea7317'],
  ['Pink', '#db2777'],
  ['Purple', '#9333ea']
]

export const SIDEBAR_PRESETS = { narrow: 220, normal: 264, wide: 340 }
export const SIDEBAR_MIN = 200
export const SIDEBAR_MAX = 520
/** Earlier versions kept the appearance in localStorage. */
const LEGACY_KEY = 'brainspace.appearance'

export function readAppearance(stored: unknown): Appearance {
  let saved = stored
  if (saved === undefined) {
    try {
      saved = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '{}')
    } catch {
      saved = {}
    }
  }
  const a = { ...DEFAULT_APPEARANCE, ...(saved as Partial<Appearance>) }
  // earlier versions stored 'narrow' | 'normal' | 'wide'
  if (typeof a.sidebarWidth !== 'number')
    a.sidebarWidth = SIDEBAR_PRESETS[a.sidebarWidth as keyof typeof SIDEBAR_PRESETS] ?? DEFAULT_APPEARANCE.sidebarWidth
  if (typeof a.pluginTheme !== 'string') a.pluginTheme = null
  return a
}

/** The text on a custom accent: white or the dark ink, whichever reads better, and black where neither reaches 4.5:1. */
export function textOnAccent(colour: string): '' | 'dark-text' | 'black-text' {
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const v = parseInt(hex.slice(at, at + 2), 16) / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const own = luminance(colour) + 0.05
  const white = 1.05 / own
  const dark = own / (luminance('#171821') + 0.05)
  if (Math.max(white, dark) < 4.5) return 'black-text'
  return dark > white ? 'dark-text' : ''
}

export function apply(a: Appearance, themes: readonly PluginThemeGroup[] = [], systemScheme: 'light' | 'dark' = 'light'): void {
  const root = document.documentElement
  applyThemeVariables(root, {})
  root.dataset.theme = a.theme
  root.dataset.density = a.density
  root.dataset.sidebar = a.sidebarSide
  root.dataset.width = a.width
  root.dataset.motion = a.motion
  root.style.setProperty('--sidebar-w', `${a.sidebarWidth}px`)
  root.toggleAttribute('data-sidebar-hidden', a.sidebarHidden)
  if (a.background) root.style.setProperty('--tint', a.background)
  else root.style.removeProperty('--tint')
  root.toggleAttribute('data-tinted', a.background !== null)
  const mode = a.theme === 'system' ? systemScheme : a.theme
  const preset = selectedTheme(a)
  const accent = preset && a.accent ? preset[mode] : a.accent
  if (accent) root.style.setProperty('--accent', accent)
  else root.style.removeProperty('--accent')
  if (preset || a.accent === null) root.removeAttribute('data-custom-accent')
  else root.setAttribute('data-custom-accent', textOnAccent(a.accent))
  applyThemeVariables(root, themeVariables(findTheme(themes, a.pluginTheme), mode))
}

const DARK_QUERY = '(prefers-color-scheme: dark)'

function useSystemScheme(): 'light' | 'dark' {
  const [dark, setDark] = useState(() => window.matchMedia?.(DARK_QUERY).matches ?? false)
  useEffect(() => {
    const query = window.matchMedia?.(DARK_QUERY)
    if (!query) return
    const update = (): void => setDark(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return dark ? 'dark' : 'light'
}

export function useAppearance(): [Appearance, (change: Partial<Appearance>) => void] {
  const [appearance, setAppearance] = useSetting('appearance', readAppearance)
  const themes = usePluginThemes()
  const systemScheme = useSystemScheme()
  // before the children's effects, so the sidebar the menu's search shows is visible when it focuses its field
  useLayoutEffect(() => apply(appearance, themes, systemScheme), [appearance, themes, systemScheme])
  return [appearance, (change) => setAppearance((a) => ({ ...a, ...change }))]
}
