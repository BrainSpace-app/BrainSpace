import { isWithin, movedPath } from '../../shared/notes'
import type { CarriedItem } from './dragItem'

/** A note or a PDF open in the second pane of the split view. */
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
const SNAP = 0.03
const HOLD = 0.03
const STORAGE_KEY = 'brainspace.splitLayout'

export const clampShare = (share: number): number =>
  Number.isFinite(share) ? Math.min(MAX_SHARE, Math.max(MIN_SHARE, share)) : DEFAULT_SHARE

/** A share near the middle snaps to half and half. */
export const snapShare = (share: number): number => (Math.abs(share - DEFAULT_SHARE) < SNAP ? DEFAULT_SHARE : clampShare(share))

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

/** What a dragged sidebar item opens as, if it can be shown in a pane. */
export function paneOf(item: CarriedItem | null): OpenPane | null {
  if (item?.kind === 'note') return { page: 'note', path: item.path }
  if (item?.kind === 'file' && /\.pdf$/i.test(item.path)) return { page: 'pdf', path: item.path }
  return null
}

export const carriedOf = (pane: OpenPane): CarriedItem => ({ kind: pane.page === 'note' ? 'note' : 'file', path: pane.path })

/** Where the line between the two halves is, as a share of the width from the left. */
export const boundaryOf = (open: boolean, { share, side }: SplitLayout): number => (!open ? 0.5 : side === 'right' ? 1 - share : share)

/** The half under the pointer, `x` being its share of the width from the left. */
export const sideAt = (x: number, boundary: number, held: SplitSide | null = null): SplitSide =>
  x < boundary + (held === 'left' ? HOLD : held === 'right' ? -HOLD : 0) ? 'left' : 'right'

export const samePane = (a: OpenPane | null, b: OpenPane | null): boolean => !!a && !!b && a.page === b.page && a.path === b.path

export type DropResult = { split: OpenPane; side: SplitSide } | { main: OpenPane }

/**
 * What dropping `dropped` on the `at` half does. Without a split it opens there. On the split pane it replaces what
 * the pane shows, and on the other half it opens in the main area, unless it is the pane itself, dragged by its title
 * bar: then the pane moves to that side.
 */
export function dropInto(split: OpenPane | null, side: SplitSide, dropped: OpenPane, at: SplitSide): DropResult {
  if (!split || at === side) return { split: dropped, side: at }
  if (samePane(split, dropped)) return { split, side: at }
  return { main: dropped }
}

/** The pane after a note, PDF or folder at `from` moved to `to`, or null once it was trashed (`to` null). */
export function splitAfterMove(pane: OpenPane, from: string, to: string | null): OpenPane | null {
  if (!isWithin(pane.path, from)) return pane
  return to === null ? null : { ...pane, path: movedPath(pane.path, from, to) }
}

/**
 * Whether `el` is in the pane that was pressed or focused last, so that only that pane takes the keys. With no split
 * open, every element is.
 */
export function inActivePane(el: Element | null): boolean {
  const frame = el?.closest('[data-pane]')
  const layout = frame?.closest('[data-active-pane]')
  return !frame || !layout || layout.getAttribute('data-active-pane') === frame.getAttribute('data-pane')
}
