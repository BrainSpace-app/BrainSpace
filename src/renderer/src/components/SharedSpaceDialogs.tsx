import { notesChanged } from '../noteSession'
import { reloadSettings } from '../settings'
import { useSharedSpaces } from '../sharedSpaces'
import type { Notify } from '../util'
import { JoinSpaceDialog } from './JoinSpaceDialog'
import { ShareSpaceDialog } from './ShareSpaceDialog'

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
  const { dialog, close } = useSharedSpaces()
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
  if (dialog?.kind === 'share') return <ShareSpaceDialog key={dialog.path} path={dialog.path} notify={notify} onSettings={onSettings} onClose={close} />
  if (dialog?.kind === 'join') return <JoinSpaceDialog notify={notify} onSettings={onSettings} onJoined={settle} onOpen={onOpen} onClose={close} />
  return null
}
