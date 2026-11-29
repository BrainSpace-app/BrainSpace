import { isWithin, movedPath } from '../../shared/notes'

/** What the second pane of the split view shows: a note, a PDF, or the list to pick one from. */
export type SplitPane = OpenPane | { page: 'choose' }

/** A note or a PDF open in the split view. */
export type OpenPane = { page: 'note'; path: string } | { page: 'pdf'; path: string }

/** Which side of the window the second pane is on. */
export type SplitSide = 'left' | 'right'

export interface SplitLayout {
  /** The second pane's share of the width, from MIN_SHARE to MAX_SHARE. */
  share: number
  side: SplitSide
}

export const DEFAULT_SHARE = 0.5
const MIN_SHARE = 0.25
const MAX_SHARE = 0.75
const STORAGE_KEY = 'brainspace.splitLayout'

export const clampShare = (share: number): number =>
  Number.isFinite(share) ? Math.min(MAX_SHARE, Math.max(MIN_SHARE, share)) : DEFAULT_SHARE

export function readSplitLayout(stored: string | null): SplitLayout {
  try {
    const value: unknown = stored ? JSON.parse(stored) : null
    if (!value || typeof value !== 'object') return { share: DEFAULT_SHARE, side: 'right' }
    const { share, side } = value as Partial<SplitLayout>
    return { share: clampShare(typeof share === 'number' ? share : DEFAULT_SHARE), side: side === 'left' ? 'left' : 'right' }
  } catch {
    return { share: DEFAULT_SHARE, side: 'right' }
  }
}

export function loadSplitLayout(): SplitLayout {
  try {
    return readSplitLayout(localStorage.getItem(STORAGE_KEY))
  } catch {
    return readSplitLayout(null)
  }
}

export function saveSplitLayout(layout: SplitLayout): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
  } catch {
    // a preference: the split still works without it
  }
}

/** The pane after a note, PDF or folder at `from` moved to `to`, or was trashed (`to` null). */
export function splitAfterMove(pane: SplitPane, from: string, to: string | null): SplitPane {
  if (pane.page === 'choose' || !isWithin(pane.path, from)) return pane
  return to === null ? { page: 'choose' } : { ...pane, path: movedPath(pane.path, from, to) }
}
