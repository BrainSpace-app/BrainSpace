import { useRef } from 'react'
import { FileText, Folder, Layers, Plus, LayoutGrid, Users } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import styles from '../css/CreateButtons.module.css'
import { Button } from './shadcn/button'
import { isMobile } from '../platform'
import { useSharedSpaces } from '../sharedSpaces'

export function CreateButtons({
  onDeck,
  onNote,
  onFolder,
  onSpace
}: {
  onDeck: () => void
  onNote: () => void
  onFolder: () => void
  onSpace?: () => void
}) {
  const picked = useRef<(() => void) | null>(null)
  const { join } = useSharedSpaces()
  const trigger = useRef<HTMLButtonElement>(null)
  const items = [
    ...(onSpace ? [{ Icon: LayoutGrid, onClick: onSpace, title: 'New space' }] : []),
    { Icon: Layers, onClick: onDeck, title: 'New deck' },
    { Icon: FileText, onClick: onNote, title: 'New note' },
    { Icon: Folder, onClick: onFolder, title: 'New folder' },
    ...(onSpace && !isMobile ? [{ Icon: Users, onClick: () => join(), title: 'Join a shared space…' }] : [])
  ]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="xs" className={styles.trigger} data-tour="create">
          <Plus /> New
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!picked.current) return
          event.preventDefault()
          trigger.current?.focus()
          picked.current()
          picked.current = null
        }}
      >
        {items.map(({ Icon, onClick, title }) => (
          <DropdownMenuItem key={title} onSelect={() => (picked.current = onClick)}>
            <Icon /> {title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
