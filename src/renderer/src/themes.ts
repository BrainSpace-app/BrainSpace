import type { Appearance } from './appearance'

/** Presets use the existing appearance fields so custom colors and older settings stay compatible. */
export const THEMES = [
  { name: 'BrainSpace', description: 'Clean and familiar', background: null, accent: null, preview: '#ef7d5f' },
  { name: 'Grove', description: 'Quiet forest greens', background: '#3fbf8f', accent: '#0d9488', preview: '#3fbf8f' },
  { name: 'Ocean', description: 'Cool coastal blues', background: '#4a9be8', accent: '#2f7cf6', preview: '#4a9be8' },
  { name: 'Ember', description: 'Warm amber tones', background: '#e0a458', accent: '#c24e2a', preview: '#d88b55' },
  { name: 'Iris', description: 'Soft violet hues', background: '#9b7be8', accent: '#7953c7', preview: '#9b7be8' },
  { name: 'Rose', description: 'A little more color', background: '#e86a92', accent: '#bc3569', preview: '#e86a92' }
] as const

export function selectedTheme(appearance: Pick<Appearance, 'background' | 'accent'>) {
  return THEMES.find((theme) => theme.background === appearance.background && theme.accent === appearance.accent)
}
