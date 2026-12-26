import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { DismissableLayer, FocusScope } from 'radix-ui/internal'

const SCROLL_EVENTS = ['wheel', 'touchmove']

const keepFocus = (event: Event): void => event.preventDefault()

function usePageOutOfReach(): void {
  useEffect(() => {
    const page = document.getElementById('root')
    if (!page) return
    page.inert = true
    return () => {
      page.inert = false
    }
  }, [])
}

export function PluginPopups({ onEscape, children }: { onEscape: () => void; children: ReactNode }) {
  const layer = useRef<HTMLDivElement>(null)

  const inPopup = useCallback((target: EventTarget | null): boolean => {
    const dialog = layer.current?.closest('[role="dialog"]')
    return target instanceof Element && !!dialog && !dialog.contains(target) && !target.contains(dialog)
  }, [])

  usePageOutOfReach()

  useEffect(() => {
    const { body } = document
    const keepFromScrollLock = (event: Event): void => {
      if (inPopup(event.target)) event.stopPropagation()
    }
    for (const type of SCROLL_EVENTS) body.addEventListener(type, keepFromScrollLock, { passive: true })
    return () => {
      for (const type of SCROLL_EVENTS) body.removeEventListener(type, keepFromScrollLock)
    }
  }, [inPopup])

  const escape = (event: KeyboardEvent): void => {
    if (inPopup(event.target)) return
    event.preventDefault()
    onEscape()
  }

  return (
    <DismissableLayer.Root asChild onEscapeKeyDown={escape}>
      <FocusScope.Root ref={layer} onMountAutoFocus={keepFocus} onUnmountAutoFocus={keepFocus}>
        {children}
      </FocusScope.Root>
    </DismissableLayer.Root>
  )
}
