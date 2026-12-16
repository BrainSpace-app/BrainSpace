import type { Appearance } from './appearance'

/** Presets use the existing appearance fields so custom colors and older settings stay compatible. */
export const THEMES = [
  { name: 'BrainSpace', description: 'Clear blue', background: null, accent: null, light: '#2563eb', dark: '#60a5fa' },
  { name: 'Grove', description: 'Mint and teal', background: '#3fbf8f', accent: '#0d9488', light: '#086c60', dark: '#56dfba' },
  { name: 'Ocean', description: 'Coastal blue', background: '#4a9be8', accent: '#2f7cf6', light: '#185ac4', dark: '#7cbaff' },
  { name: 'Ember', description: 'Copper and amber', background: '#e0a458', accent: '#c24e2a', light: '#964214', dark: '#ffb55c' },
  { name: 'Iris', description: 'Soft violet', background: '#9b7be8', accent: '#7953c7', light: '#6841b1', dark: '#be9cff' },
  { name: 'Rose', description: 'Raspberry pink', background: '#e86a92', accent: '#bc3569', light: '#a42a5b', dark: '#ff94b7' },
  { name: 'Graphite', description: 'Cool gray', background: '#64748b', accent: '#374151', light: '#374151', dark: '#c3cddc' },
  { name: 'Matcha', description: 'Leaf green', background: '#a6bb62', accent: '#48621c', light: '#48621c', dark: '#b7da77' },
  { name: 'Lagoon', description: 'Turquoise on blue', background: '#178cc3', accent: '#00677b', light: '#00677b', dark: '#51dfef' },
  { name: 'Mocha', description: 'Coffee and cream', background: '#bb946d', accent: '#784831', light: '#784831', dark: '#e9b88e' },
  { name: 'Twilight', description: 'Periwinkle', background: '#5554b6', accent: '#4746bf', light: '#4746bf', dark: '#a3adff' },
  { name: 'Hibiscus', description: 'Coral on plum', background: '#a1499e', accent: '#b02e40', light: '#b02e40', dark: '#ff9082' }
] as const

export function selectedTheme(appearance: Pick<Appearance, 'background' | 'accent'>) {
  return THEMES.find((theme) => theme.background === appearance.background && theme.accent === appearance.accent)
}
