export type ActivityAction = 'added' | 'edited' | 'renamed' | 'moved' | 'deleted' | 'joined' | 'left'
export type ActivityKind = 'note' | 'pdf' | 'file' | 'folder' | 'deck' | 'card' | 'page' | 'member'

export interface ActivityEntry {
  id: string
  at: number
  by: string
  me: boolean
  action: ActivityAction
  kind: ActivityKind
  name: string
  from: string | null
  path: string | null
  deckId: number | null
  count: number
  isNew: boolean
}

export interface ActivityQuery {
  before?: string
  limit?: number
  by?: string
  path?: string
  deckId?: number
}

export interface ActivityPage {
  entries: ActivityEntry[]
  hasMore: boolean
}

export interface ActivityUnseen {
  path: string
  count: number
}

export interface WorkingOn {
  name: string
  path: string | null
  deckId: number | null
}

export interface SpaceActivityApi {
  spaceActivity(space: string, query: ActivityQuery): Promise<ActivityPage>
  spaceActivitySeen(space: string): Promise<void>
  spaceActivityUnseen(): Promise<ActivityUnseen[]>
  spaceWorkingOn(space: string, item: { path: string } | { deckId: number } | null): Promise<void>
  spaceWorkers(space: string): Promise<WorkingOn[]>
  onSpaceActivity(handler: (space: string) => void): () => void
}

export interface SyncProgress {
  phase: 'downloading' | 'uploading'
  done: number
  total: number
  remainingMs: number | null
}
