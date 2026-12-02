import { useEffect, useSyncExternalStore } from 'react'
import { openWithType } from './openWith'

// The system's icons of files (main/fileIcons.ts), one per kind of file: every PDF shows the icon of the app that
// opens PDFs. They are asked for together, a moment after the files show, and kept while the window is open.

/** A kind's icon as a data URL; null when the system gives none (off the Mac), so the window draws its own. */
const icons = new Map<string, string | null>()
const waiting = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0
/** At most this many icons per call: a large one is a few kilobytes of PNG. */
const BATCH = 40

function changed(): void {
  version++
  listeners.forEach((listener) => listener())
}

async function fetchWaiting(): Promise<void> {
  const batch = [...waiting].slice(0, BATCH)
  for (const [kind] of batch) waiting.delete(kind)
  let drawn: Record<string, string> = {}
  try {
    drawn = await window.api.noteFileIcons(batch.map(([, path]) => path))
  } catch {
    // the window's own icons stay
  }
  for (const [kind, path] of batch) icons.set(kind, drawn[path] ?? null)
  changed()
  if (waiting.size) void fetchWaiting()
}

function ask(path: string): void {
  const kind = openWithType(path, false)
  if (icons.has(kind) || waiting.has(kind)) return
  const first = waiting.size === 0
  waiting.set(kind, path)
  if (first) setTimeout(() => void fetchWaiting(), 0)
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The system's icon for a file of the notes folder, or null while there is none (yet). */
export function useFileIcon(path: string): string | null {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => ask(path), [path])
  return icons.get(openWithType(path, false)) ?? null
}
