import { SquareDashedMousePointer, type LucideProps } from 'lucide-react'
import { useSpaceIconName, useSpaceIconSet } from '../spaceIcons'

/** An icon by its name in Lucide, or the icon of every space while it loads or when there is none by that name. */
export function NamedIcon({ name, ...props }: { name: string | undefined } & LucideProps) {
  const set = useSpaceIconSet(name !== undefined)
  const Icon = (name && set?.byAnyName[name]) || SquareDashedMousePointer
  return <Icon {...props} />
}

/** The icon of the space of a folder: the one picked for it, else the icon of every space. */
export function SpaceIcon({ path, ...props }: { path: string } & LucideProps) {
  return <NamedIcon name={useSpaceIconName(path)} {...props} />
}
