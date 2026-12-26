import { notesChanged } from '../noteSession'
import { reloadSettings } from '../settings'
import { ONLY_FOR_ME, spaceName, useSharedSpaces, type LeavingQuestion } from '../sharedSpaces'
import type { Notify } from '../util'
import { JoinSpaceDialog } from './JoinSpaceDialog'
import { Button } from './shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'
import { ShareSpaceDialog } from './ShareSpaceDialog'

function LeavingDialog({ question: { name, count, space, answer } }: { question: LeavingQuestion }) {
  const title = spaceName(space.path)
  const them = count === 1 ? 'it' : 'them'
  return (
    <Dialog open onOpenChange={(open) => !open && answer(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Move {count === 1 ? `“${name}”` : `${count} items`} out of “{ONLY_FOR_ME}”?
          </DialogTitle>
          <DialogDescription>
            {space.role === 'read' ? `The others get ${them} if you can edit “${title}” later.` : `Everyone in “${title}” gets ${them}.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => answer(false)}>
            Cancel
          </Button>
          <Button onClick={() => answer(true)}>{space.role === 'read' ? 'Move' : 'Share'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SharedSpaceDialogs({
  notify,
  reload,
  onSettings,
  onOpen,
  onMoved,
  onShowDeck
}: {
  notify: Notify
  reload: () => Promise<void>
  onSettings: () => void
  onOpen: (path: string) => void
  onMoved: (from: string, to: string) => void
  onShowDeck: (space: string, deck: string) => void
}) {
  const { dialog, leaving, share, close } = useSharedSpaces()
  const refresh = async (): Promise<void> => {
    await reloadSettings()
    await reload()
    notesChanged()
  }
  const showArrived = async (path: string): Promise<void> => {
    close()
    await refresh()
    onOpen(path)
  }
  const settle = async (path: string, folder: string): Promise<void> => {
    if (folder) {
      try {
        onMoved(path, await window.api.moveNote(path, folder))
      } catch {
        notify(`You joined. The space is at the top level, as it could not go into “${folder}”.`, 'error')
      }
    }
    await refresh()
  }
  if (leaving) return <LeavingDialog question={leaving} />
  if (dialog?.kind === 'share') return <ShareSpaceDialog key={dialog.path} path={dialog.path} notify={notify} onSettings={onSettings} onShowSpace={share} onShowDeck={(deck) => onShowDeck(dialog.path, deck)} onClose={close} />
  if (dialog?.kind === 'join') return <JoinSpaceDialog link={dialog.link} opening={dialog.opening} notify={notify} onArrived={showArrived} onJoined={settle} onClose={close} />
  return null
}
