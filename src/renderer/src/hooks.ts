import { useCallback, useEffect, useState, type DependencyList } from 'react'
import { errorMessage, type Notify } from './util'

/** Runs an action and shows its error, if any, as a toast. */
export function useRun(notify: Notify): (action: () => Promise<unknown>) => Promise<void> {
  return useCallback(
    async (action) => {
      try {
        await action()
      } catch (e) {
        notify(errorMessage(e), 'error')
      }
    },
    [notify]
  )
}

/** Loads data whenever `deps` change; null until it arrives. Errors are shown as a toast. */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList, notify: Notify): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    let current = true
    load()
      .then((result) => current && setData(result))
      .catch((e) => notify(errorMessage(e), 'error'))
    return () => {
      current = false
    }
    // not `load`: callers pass a new function on every render
  }, [...deps, notify])
  return data
}
