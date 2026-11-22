import type { Store } from './db'

export const OUTSIDE_CHECK_MS = 2000

/** Calls `changed` when another connection wrote to the database since the last look; returns how to stop. */
export function watchOutsideChanges(store: Pick<Store, 'dataVersion'>, changed: () => void, every = OUTSIDE_CHECK_MS): () => void {
  let seen = store.dataVersion()
  const timer = setInterval(() => {
    let now: number
    try {
      now = store.dataVersion()
    } catch {
      // closed while the app quits
      return
    }
    if (now === seen) return
    seen = now
    changed()
  }, every)
  timer.unref?.()
  return () => clearInterval(timer)
}
