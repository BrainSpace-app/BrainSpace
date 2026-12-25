import type { LucideIcon } from 'lucide-react'
import { createContext, useContext, useEffect, useState } from 'react'

// A space can have any of Lucide's icons (lucide.dev, an open-source set under the ISC license, the one the whole
// app uses), kept by name in the space (`Space.icon`).

/** The icons to pick from at first, for the subjects people study. */
export const SUGGESTED_ICONS = [
  'BookOpen', 'Brain', 'GraduationCap', 'Library', 'NotebookPen', 'Lightbulb', 'Atom', 'FlaskConical', 'TestTube',
  'Microscope', 'Dna', 'Calculator', 'Sigma', 'Pi', 'ChartLine', 'ChartPie', 'Ruler', 'Shapes', 'Globe', 'Earth',
  'Languages', 'MessageCircle', 'Landmark', 'Scale', 'Gavel', 'Scroll', 'Stethoscope', 'HeartPulse', 'Pill', 'Bone',
  'Leaf', 'Sprout', 'Mountain', 'Sun', 'Moon', 'Telescope', 'Rocket', 'Zap', 'Magnet', 'Cpu', 'Code', 'Terminal',
  'Binary', 'Database', 'Network', 'Bug', 'Shield', 'Laptop', 'Palette', 'Brush', 'PenTool', 'Guitar', 'Mic',
  'Headphones', 'Camera', 'Film', 'Drama', 'Newspaper', 'Briefcase', 'Coins', 'Banknote', 'Factory', 'Users', 'Baby',
  'Dog', 'Bird', 'Fish', 'Flower2', 'Trophy', 'Dumbbell', 'Utensils', 'Plane', 'TrainFront', 'Car', 'Map', 'Compass',
  'Hammer', 'Wrench', 'Puzzle', 'Target', 'Flag', 'Star', 'Heart', 'Church', 'Building', 'Recycle', 'Feather',
  'Hourglass'
]

export interface IconSet {
  /** The icons to pick from, by their current names. */
  icons: Readonly<Record<string, LucideIcon>>
  /** Every icon by its current or a former name. */
  byAnyName: Readonly<Record<string, LucideIcon>>
}

let loaded: IconSet | null = null
let loading: Promise<IconSet> | null = null

export function loadSpaceIcons(): Promise<IconSet> {
  loading ??= import('./spaceIconSet').then((m) => (loaded = { icons: m.icons, byAnyName: m.iconsByAnyName }))
  return loading
}

/** All of Lucide's icons by name, once loaded (`wanted`: start loading them). */
export function useSpaceIconSet(wanted = true): IconSet | null {
  const [set, setSet] = useState(loaded)
  useEffect(() => {
    if (!wanted || set) return
    let live = true
    void loadSpaceIcons().then((icons) => live && setSet(icons))
    return () => {
      live = false
    }
  }, [wanted, set])
  return set
}

/** "FlaskConical" → "flask conical", to search the icons by their words. */
export const spokenIcon = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

/** The icons whose name has every word of the query, the suggested ones first; at most `limit`. */
export function findIcons(names: readonly string[], query: string, limit = 120): string[] {
  const parts = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!parts.length) return SUGGESTED_ICONS.filter((name) => names.includes(name))
  const hits = names.filter((name) => {
    const spoken = spokenIcon(name)
    return parts.every((part) => spoken.includes(part))
  })
  const rank = (name: string): number => (SUGGESTED_ICONS.includes(name) ? 0 : spokenIcon(name).split(' ').some((w) => parts.includes(w)) ? 1 : 2)
  return hits.sort((a, b) => rank(a) - rank(b)).slice(0, limit)
}

/** The spaces' icons by folder path, from App, so that whatever shows a space can show its icon. */
export const SpaceIconsContext = createContext<Readonly<Record<string, string>>>({})

export const useSpaceIconName = (path: string): string | undefined => useContext(SpaceIconsContext)[path]
