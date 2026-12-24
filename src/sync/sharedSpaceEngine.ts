import type { SharedSpaceMount, SharedSpaceObstacle } from '../shared/sharedSpaces'

export type FolderObstacle = Extract<SharedSpaceObstacle, { kind: 'files-off' | 'inside-shared' | 'contains-shared' | 'deck-shared' | 'error' }>

export interface KeptSpace {
  path: string | null
  notDownloaded: string[]
}

export interface SharedSpaceEngine {
  mounts(): SharedSpaceMount[]
  obstacle(path: string): FolderObstacle | null
  share(path: string): Promise<SharedSpaceMount>
  mount(doc: string, name: string): Promise<SharedSpaceMount>
  unmount(doc: string): Promise<KeptSpace>
  isSent(doc: string, target: string): boolean
}

export type IsSharedAlone = (deckDoc: string) => boolean | null
