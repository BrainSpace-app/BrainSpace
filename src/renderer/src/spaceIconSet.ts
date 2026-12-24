// Every icon of Lucide (lucide.dev, ISC), in a chunk of its own that loads the first time a space shows one.
import * as lucide from 'lucide-react'
import { icons, type LucideIcon } from 'lucide-react'

export { icons }

const currentIcons = new Set<unknown>(Object.values(icons))
const isIcon = (entry: [string, unknown]): entry is [string, LucideIcon] => currentIcons.has(entry[1])

// When Lucide renames an icon it drops the old name from `icons` but still exports it, so a space saved with the old
// name keeps its icon.
export const iconsByAnyName: Record<string, LucideIcon> = Object.fromEntries(
  Object.entries(lucide as Record<string, unknown>).filter(isIcon)
)
