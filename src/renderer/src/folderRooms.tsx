import { createContext, useContext, useEffect, useState } from 'react'
import type { FolderRoom } from '../../shared/folderLimits'

type Rooms = Record<string, FolderRoom>

/** What the daily limits of the folders leave for today, so a folder shows the counts studying it will have. */
export const FolderRoomsContext = createContext<Rooms>({})

/** Reads the rooms again whenever the decks (and with them today's counts) were read again: `version` counts those reads. */
export function useLoadedFolderRooms(version: number): Rooms {
  const [rooms, setRooms] = useState<Rooms>({})
  useEffect(() => {
    let current = true
    window.api.getFolderRooms().then(
      (read) => current && setRooms((before) => (JSON.stringify(before) === JSON.stringify(read) ? before : read)),
      () => current && setRooms({})
    )
    return () => {
      current = false
    }
  }, [version])
  return rooms
}

export const useFolderRooms = (): Rooms => useContext(FolderRoomsContext)
