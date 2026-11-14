import { readFileSync, writeFileSync } from 'node:fs'

// Where the window was when it closed, so it opens there again. Kept in a file of its own in the data folder, not
// in the database: a backup restored on another computer should not bring this computer's screen layout with it.
// No Electrobun import here, so the tests can use it with a fake window.

export interface Frame {
  x: number
  y: number
  width: number
  height: number
}

/** The window's frame while it is neither maximized nor full screen, and whether it was maximized. */
export interface WindowState extends Frame {
  maximized: boolean
}

export const DEFAULT_SIZE = { width: 1040, height: 720 }
/** Smaller than this, a saved size is taken for damaged. */
const MIN_SIZE = { width: 320, height: 240 }
/** How much of the window must be on a screen for it to count as reachable. */
const MIN_VISIBLE = { width: 120, height: 60 }

/** The part of Electrobun's BrowserWindow the state is read from. */
export interface TrackedWindow {
  getFrame(): Frame
  isMaximized(): boolean
  isFullScreen(): boolean
  isMinimized(): boolean
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** The state saved in `file`, or null when there is none or it cannot be read. */
export function readWindowState(file: string): WindowState | null {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<WindowState> | null
    if (!saved || !isNumber(saved.x) || !isNumber(saved.y) || !isNumber(saved.width) || !isNumber(saved.height)) return null
    if (saved.width < MIN_SIZE.width || saved.height < MIN_SIZE.height) return null
    return { x: saved.x, y: saved.y, width: saved.width, height: saved.height, maximized: saved.maximized === true }
  } catch {
    return null
  }
}

export function writeWindowState(file: string, state: WindowState): void {
  try {
    writeFileSync(file, JSON.stringify(state))
  } catch (e) {
    // the window opens at the default place next time
    console.error('saving the window state', e)
  }
}

const overlap = (a: Frame, b: Frame): { width: number; height: number } => ({
  width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
})

/**
 * The frame to open the window with: the saved one, or the default size (without a position, so the window is
 * centered) when nothing is saved or the saved frame is on none of the `screens`, e.g. after a monitor was
 * unplugged. Without known screens the saved frame is used as it is.
 */
export function startFrame(saved: Frame | null, screens: Frame[]): Frame | { width: number; height: number } {
  if (!saved) return DEFAULT_SIZE
  const known = screens.filter((s) => s.width > 0 && s.height > 0)
  const reachable = known.some((screen) => {
    const shown = overlap(saved, screen)
    return shown.width >= MIN_VISIBLE.width && shown.height >= MIN_VISIBLE.height
  })
  if (known.length > 0 && !reachable) return DEFAULT_SIZE
  return { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
}

/**
 * Follows the window: call `changed` when it was resized or moved, `flush` when it closes or the app quits.
 * Saves with `save` once the window has rested for `delay` ms. A maximized window keeps the frame it had before,
 * so restoring it gives that size back; a full-screen or minimized one changes nothing.
 */
export function frameTracker(
  getWindow: () => TrackedWindow | null,
  save: (state: WindowState) => void,
  initial: WindowState | null = null,
  delay = 500
): { changed: () => void; flush: () => void } {
  let state = initial
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = (): void => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    if (state) save(state)
  }
  const changed = (): void => {
    const win = getWindow()
    if (!win || win.isFullScreen() || win.isMinimized()) return
    if (win.isMaximized()) state = { ...(state ?? win.getFrame()), maximized: true }
    else state = { ...win.getFrame(), maximized: false }
    clearTimeout(timer)
    timer = setTimeout(flush, delay)
  }
  return { changed, flush }
}
