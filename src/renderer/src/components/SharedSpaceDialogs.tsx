import { notesChanged } from '../noteSession'
import { reloadSettings } from '../settings'
import { ONLY_FOR_ME, spaceName, useSharedSpaces, type LeavingQuestion } from '../sharedSpaces'
import type { Notify } from '../util'
import { JoinSpaceDialog } from './JoinSpaceDialog'
import { Button } from './shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'
import { ShareSpaceDialog } from './ShareSpaceDialog'

function LeavingDialog({ question: { name, space, answer } }: { question: LeavingQuestion }) {
  const title = spaceName(space.path)
  return (
    <Dialog open onOpenChange={(open) => !open && answer(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Move “{name}” out of “{ONLY_FOR_ME}”?
          </DialogTitle>
          <DialogDescription>
            {space.role === 'read' ? `The others get it if you can edit “${title}” later.` : `Everyone in “${title}” gets it.`}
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
  onMoved
}: {
  notify: Notify
  reload: () => Promise<void>
  onSettings: () => void
  onOpen: (path: string) => void
  onMoved: (from: string, to: string) => void
}) {
  const { dialog, leaving, close } = useSharedSpaces()
  const settle = async (path: string, folder: string): Promise<string> => {
    await reloadSettings()
    let at = path
    if (folder) {
      try {
        at = await window.api.moveNote(path, folder)
        onMoved(path, at)
      } catch {
        notify(`You joined. The space is at the top level, as it could not go into “${folder}”.`, 'error')
      }
    }
    await reload()
    notesChanged()
    return at
  }
  if (leaving) return <LeavingDialog question={leaving} />
  if (dialog?.kind === 'share') return <ShareSpaceDialog key={dialog.path} path={dialog.path} notify={notify} onSettings={onSettings} onClose={close} />
  if (dialog?.kind === 'join') return <JoinSpaceDialog notify={notify} onSettings={onSettings} onJoined={settle} onOpen={onOpen} onClose={close} />
  return null
}
