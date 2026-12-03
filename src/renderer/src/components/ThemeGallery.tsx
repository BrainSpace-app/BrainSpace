import type { CSSProperties } from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { ACCENTS, BACKGROUNDS, type Appearance } from '../appearance'
import { pluginThemeKey } from '../../../shared/pluginThemes'
import { usePluginThemes } from '../plugins/themes'
import { selectedTheme, THEMES } from '../themes'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'
import { SettingRow, SettingsChoices, SettingsDetails, SettingsSelect, SettingsSwatches } from './SettingsFields'
import styles from '../css/ThemeGallery.module.css'

export function ThemeGallery({ appearance, onChange }: {
  appearance: Appearance
  onChange: (change: Partial<Appearance>) => void
}) {
  const selected = selectedTheme(appearance)
  const pluginThemes = usePluginThemes()
  const pluginOptions = pluginThemes.flatMap((group) =>
    group.themes.map((theme): [string, string] => [pluginThemeKey(group.pluginId, theme.id), `${theme.label} (${group.pluginName})`])
  )
  return (
    <section className={styles.root} aria-label="Theme settings">
      <SettingRow label="Color mode" description="Follow your device, or always use light or dark.">
        <SettingsChoices value={appearance.theme} options={[
          ['system', 'System'], ['light', 'Light'], ['dark', 'Dark']
        ]} onChange={(theme) => onChange({ theme })} />
      </SettingRow>
      <div className={styles.heading}>
        <div><h3>Themes</h3><p>Choose a palette. Each theme includes a light and dark appearance.</p></div>
        {!selected && <span className={styles.customBadge}>Custom colors</span>}
      </div>
      <ToggleGroup type="single" value={selected?.name ?? ''} className={styles.gallery} aria-label="Theme palette"
        onValueChange={(name) => {
          const theme = THEMES.find((preset) => preset.name === name)
          if (theme) onChange({ background: theme.background, accent: theme.accent })
        }}>
        {THEMES.map((theme) => (
          <ToggleGroupItem key={theme.name} value={theme.name} className={styles.tile} aria-label={theme.name}
            style={{ '--preview-color': theme.preview } as CSSProperties}>
            <span className={styles.previews} aria-hidden="true">
              <span className={styles.variant}><span className={styles.lightOrb} /><span><Sun size={11} />Light</span></span>
              <span className={styles.variant}><span className={styles.darkOrb} /><span><Moon size={11} />Dark</span></span>
            </span>
            <span className={styles.tileFooter}>
              <span className={styles.tileText}><strong>{theme.name}</strong><span>{theme.description}</span></span>
              <span className={styles.selection} aria-hidden="true">{selected?.name === theme.name && <Check size={14} />}</span>
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {pluginOptions.length > 0 && (
        <SettingRow label="Plug-in theme" description="Colors from a plug-in, on top of the palette. A theme may style only light or only dark.">
          <SettingsSelect value={appearance.pluginTheme ?? ''} options={[['', 'None'], ...pluginOptions]}
            onChange={(pluginTheme) => onChange({ pluginTheme: pluginTheme || null })} />
        </SettingRow>
      )}
      <p className={styles.hint}><Monitor size={14} aria-hidden="true" />
        {appearance.theme === 'system' ? 'Light and dark switch automatically with your device.' : `${appearance.theme === 'light' ? 'Light' : 'Dark'} appearance is always on.`}
      </p>
      <SettingsDetails title="Customize colors">
        <SettingRow label="Background tint"><SettingsSwatches value={appearance.background} colors={BACKGROUNDS} onChange={(background) => onChange({ background })} /></SettingRow>
        <SettingRow label="Accent color"><SettingsSwatches value={appearance.accent} colors={ACCENTS} onChange={(accent) => onChange({ accent })} /></SettingRow>
      </SettingsDetails>
    </section>
  )
}
