import type { CSSProperties } from 'react'
import { findBackground, tileImage, type PluginBackground, type PluginBackgroundGroup } from '../../shared/pluginBackgrounds'
import type { SpaceLook, SpacePattern } from '../../shared/spaces'
import styles from './css/SpaceLook.module.css'
import patterns from './css/SpacePatterns.module.css'

export const patternClass = (pattern: SpacePattern): string => (pattern === 'none' ? '' : patterns[pattern])

export const backgroundStyle = ({ light, dark, tile }: PluginBackground): CSSProperties =>
  ({
    '--own-light': light.background,
    '--own-dark': dark.background,
    '--own-ink-light': light.ink,
    '--own-ink-dark': dark.ink,
    ...(tile && {
      '--own-tile-light': tileImage(tile, light.ink),
      '--own-tile-dark': tileImage(tile, dark.ink),
      '--own-tile-size': `${tile.size}px`
    })
  }) as CSSProperties

export const backgroundClass = ({ pattern, tile }: PluginBackground): string =>
  [styles.surface, styles.own, tile ? styles.tiled : patternClass(pattern)].filter(Boolean).join(' ')

export function spaceSurface(look: SpaceLook, groups: readonly PluginBackgroundGroup[] = []): { className: string; style: CSSProperties | undefined } {
  const own = findBackground(groups, look.background)
  if (own) return { className: backgroundClass(own), style: backgroundStyle(own) }
  return { className: [styles.surface, styles[`color-${look.color}`], patternClass(look.pattern)].filter(Boolean).join(' '), style: undefined }
}
