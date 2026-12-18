import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DependencyList, type RefObject, type SyntheticEvent } from 'react'
import { errorMessage, type Notify } from './util'

/**
 * Runs `action` each time `request` goes up after the component mounted. The app counts menu commands such as ⌘N;
 * a page that opens later must not act on one made before.
 */
export function useRequest(request: number, action: () => void): void {
  const seen = useRef(request)
  useEffect(() => {
    if (request === seen.current) return
    seen.current = request
    action()
  }, [request, action])
}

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

/** Loads data whenever `deps` change; null until it arrives. Errors are shown as a toast (of the latest load only). */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList, notify: Notify): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    let current = true
    load()
      .then((result) => current && setData(result))
      // a load that was replaced (deps changed) may fail, e.g. because a newer one stopped it: nobody waits for it
      .catch((e) => current && notify(errorMessage(e), 'error'))
    return () => {
      current = false
    }
    // not `load`: callers pass a new function on every render
  }, [...deps, notify])
  return data
}

/** Copies text to the clipboard; `copied` stays true for a moment, for the button's feedback. */
export function useCopy(): { copied: boolean; copy: (text: string) => void } {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = (text: string): void => void window.api.copyText(text).then(() => setCopied(true), () => {})
  return { copied, copy }
}

/**
 * Mounts a Radix primitive around a trigger only once it is needed: each one costs several components, which adds up
 * in long lists. Wrapping the trigger remounts its element, so the new one takes back the focus of the old one.
 */
export function useMountOnDemand<T extends HTMLElement>(): {
  mounted: boolean
  /** Opened at once: the trigger was pressed before the primitive was there to see it. */
  openAtOnce: boolean
  mount: (e: SyntheticEvent<HTMLElement>, open?: boolean) => void
  trigger: RefObject<T | null>
} {
  const [state, setState] = useState({ mounted: false, openAtOnce: false })
  const trigger = useRef<T>(null)
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (!state.mounted || !refocus.current) return
    refocus.current = false
    trigger.current?.focus()
  }, [state.mounted])
  const mount = (e: SyntheticEvent<HTMLElement>, open = false): void => {
    refocus.current = document.activeElement === e.currentTarget
    setState({ mounted: true, openAtOnce: open })
  }
  return { ...state, mount, trigger }
}
