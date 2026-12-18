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
 * in long lists. Wrapping the trigger remounts its element, so the new one takes back the focus of the old one and
 * gets `replay`, an event the old one received before the primitive was there to handle it.
 */
export function useMountOnDemand<T extends HTMLElement>(): {
  mounted: boolean
  mount: (e: SyntheticEvent<HTMLElement>, replay?: Event) => void
  trigger: RefObject<T | null>
} {
  const [mounted, setMounted] = useState(false)
  const trigger = useRef<T>(null)
  const refocus = useRef(false)
  const replayed = useRef<Event | null>(null)
  useLayoutEffect(() => {
    if (!mounted || !refocus.current) return
    refocus.current = false
    trigger.current?.focus()
  }, [mounted])
  // an effect, not a layout effect: Radix listens on the document from its own effects
  useEffect(() => {
    const event = replayed.current
    replayed.current = null
    if (mounted && event) trigger.current?.dispatchEvent(event)
  }, [mounted])
  const mount = (e: SyntheticEvent<HTMLElement>, replay?: Event): void => {
    refocus.current = document.activeElement === e.currentTarget
    if (replay) replayed.current = replay
    setMounted(true)
  }
  return { mounted, mount, trigger }
}
