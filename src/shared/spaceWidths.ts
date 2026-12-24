import { COLUMNS } from './spaces'

export interface ResizeFrame {
  gridLeft: number
  gridRight: number
  gap: number
  moduleLeft: number
  windowRight: number
}

export const ALL_WIDTHS: readonly number[] = Array.from({ length: COLUMNS }, (_, i) => i + 1)

export function readShownWidths(value: string): readonly number[] {
  const widths = value.trim().split(/\s+/).map(Number).filter((w) => ALL_WIDTHS.includes(w))
  return widths.length ? widths : ALL_WIDTHS
}

export const shownWidth = (w: number, shown: readonly number[]): number => shown.find((s) => s >= w) ?? shown[shown.length - 1]

function rightEdge(width: number, frame: ResizeFrame): number {
  const column = (frame.gridRight - frame.gridLeft + frame.gap) / COLUMNS
  const columnsLeft = Math.min(Math.max(Math.round((frame.gridRight + frame.gap - frame.moduleLeft) / column), 1), COLUMNS)
  if (width <= columnsLeft) return frame.moduleLeft + width * column - frame.gap
  const room = Math.max(frame.windowRight - frame.gridRight, 0)
  return frame.gridRight + (width - columnsLeft) * Math.min(column, room / (COLUMNS - columnsLeft))
}

export function widthAt(edge: number, frame: ResizeFrame, shown: readonly number[]): number {
  const distance = (width: number): number => Math.abs(rightEdge(width, frame) - edge)
  return shown.reduce((best, width) => (distance(width) < distance(best) ? width : best))
}

export const savedWidth = (stored: number, chosen: number, shown: readonly number[]): number =>
  shownWidth(stored, shown) === chosen ? stored : chosen

export function widthForKey(key: string, stored: number, shown: readonly number[]): number | null {
  const at = shown.indexOf(shownWidth(stored, shown))
  const steps: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: shown.length - 1 }
  if (!(key in steps)) return null
  return savedWidth(stored, shown[Math.min(Math.max(steps[key], 0), shown.length - 1)], shown)
}
