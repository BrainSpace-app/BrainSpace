// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { findTheme, themeVariables, type PluginThemeGroup } from '../../../shared/pluginThemes'
import { apply, DEFAULT_APPEARANCE, readAppearance } from '../appearance'
import { applyThemeVariables } from './themes'

const groups: PluginThemeGroup[] = [
  {
    pluginId: 'looks',
    pluginName: 'Looks',
    themes: [
      { id: 'night', label: 'Night', dark: { '--bg-base': '#101820', '--accent': '#ffcc00' } },
      { id: 'paper', label: 'Paper', light: { '--bg-base': '#fbf5e6' }, dark: { '--text': '#eee' } }
    ]
  }
]
const root = (): HTMLElement => document.documentElement
const style = (name: string): string => root().style.getPropertyValue(name)

beforeEach(() => {
  applyThemeVariables(root(), {})
  root().removeAttribute('style')
})

describe('applyThemeVariables', () => {
  it('sets variables and takes them away again, leaving others alone', () => {
    root().style.setProperty('--sidebar-w', '300px')
    applyThemeVariables(root(), { '--bg-base': '#101820', '--radius': '4px' })
    expect(style('--bg-base')).toBe('#101820')
    applyThemeVariables(root(), { '--text': '#fff' })
    expect(style('--bg-base')).toBe('')
    expect(style('--radius')).toBe('')
    expect(style('--text')).toBe('#fff')
    applyThemeVariables(root(), {})
    expect(style('--text')).toBe('')
    expect(style('--sidebar-w')).toBe('300px')
  })

  it('sets only allowed variables with valid values', () => {
    applyThemeVariables(root(), { '--bg': '#000', '--accent': 'url(x)', '--text': '#fff' } as never)
    expect(style('--bg')).toBe('')
    expect(style('--accent')).toBe('')
    expect(style('--text')).toBe('#fff')
  })
})

describe('apply', () => {
  const chosen = { ...DEFAULT_APPEARANCE, pluginTheme: 'plugin:looks/night' }

  it('uses the dark map in dark mode and nothing in light mode', () => {
    apply({ ...chosen, theme: 'dark' }, groups)
    expect(style('--accent')).toBe('#ffcc00')
    apply({ ...chosen, theme: 'light' }, groups)
    expect(style('--accent')).toBe('')
    expect(style('--bg-base')).toBe('')
  })

  it('follows the device in system mode', () => {
    apply(chosen, groups, 'dark')
    expect(style('--bg-base')).toBe('#101820')
    apply(chosen, groups, 'light')
    expect(style('--bg-base')).toBe('')
    apply({ ...chosen, pluginTheme: 'plugin:looks/paper' }, groups, 'light')
    expect(style('--bg-base')).toBe('#fbf5e6')
  })

  it('removes the theme when another option is chosen or the plug-in is gone, without error', () => {
    apply({ ...chosen, theme: 'dark' }, groups)
    apply({ ...chosen, theme: 'dark', pluginTheme: null }, groups)
    expect(style('--accent')).toBe('')
    apply({ ...chosen, theme: 'dark' }, groups)
    apply({ ...chosen, theme: 'dark' }, [])
    expect(style('--accent')).toBe('')
    apply({ ...chosen, theme: 'dark', pluginTheme: 'plugin:looks/removed' }, groups)
    expect(style('--bg-base')).toBe('')
  })

  it('keeps the user’s own accent when a theme ends', () => {
    apply({ ...chosen, theme: 'dark', accent: '#2f7cf6' }, groups)
    expect(style('--accent')).toBe('#ffcc00')
    apply({ ...chosen, theme: 'dark', accent: '#2f7cf6', pluginTheme: null }, groups)
    expect(style('--accent')).toBe('#2f7cf6')
  })

  it('finds nothing for an unknown theme', () => {
    expect(themeVariables(findTheme(groups, 'plugin:looks/nope'), 'dark')).toEqual({})
  })
})

describe('the stored setting', () => {
  it('reads settings from before plug-in themes as having none', () => {
    expect(readAppearance({ theme: 'dark', accent: '#2f7cf6' })).toMatchObject({ theme: 'dark', pluginTheme: null })
    expect(readAppearance(undefined).pluginTheme).toBeNull()
  })

  it('keeps a stored theme and ignores one that is not text', () => {
    expect(readAppearance({ pluginTheme: 'plugin:looks/night' }).pluginTheme).toBe('plugin:looks/night')
    expect(readAppearance({ pluginTheme: 5 }).pluginTheme).toBeNull()
  })
})
