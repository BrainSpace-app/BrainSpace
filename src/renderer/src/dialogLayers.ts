import { useEffect, useRef } from 'react'

const DIALOGS = '[role="dialog"], [role="alertdialog"]'
const POPPER = '[data-radix-popper-content-wrapper]'

const blocksThePage = (dialog: Element): boolean =>
  dialog.getAttribute('data-state') !== 'closed' && dialog.closest(POPPER) === null

export const topDialog = (): Element | null => [...document.querySelectorAll(DIALOGS)].filter(blocksThePage).at(-1) ?? null

export const dialogOpen = (): boolean => topDialog() !== null

export function useKeysOutsideDialogs(onKey: (e: KeyboardEvent) => void): void {
  const latest = useRef(onKey)
  useEffect(() => {
    latest.current = onKey
  })
  useEffect(() => {
    let openAtPress = false
    const beforeDialogs = (): void => {
      openAtPress = dialogOpen()
    }
    const afterDialogs = (e: KeyboardEvent): void => {
      if (!openAtPress && !dialogOpen()) latest.current(e)
    }
    window.addEventListener('keydown', beforeDialogs, true)
    window.addEventListener('keydown', afterDialogs)
    return () => {
      window.removeEventListener('keydown', beforeDialogs, true)
      window.removeEventListener('keydown', afterDialogs)
    }
  }, [])
}
