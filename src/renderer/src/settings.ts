import { useCallback, useEffect, useRef, useState } from 'react'

// App-wide settings live in the database (see `window.api.settings`). They are read once at startup,
// so the first render already uses them, and each change is written back right away.

let loaded: Record<string, unknown> = {}

export async function loadSettings(): Promise<void> {
  loaded = await window.api.settings()
}

const watchers = new Set<(changed?: string) => void>()

/** Reads the settings again, e.g. after an assistant changed a space through MCP, and updates what shows them. */
export async function reloadSettings(): Promise<void> {
  await loadSettings().catch((e) => console.error('reading the settings again', e))
  watchers.forEach((watch) => watch())
}

/** A stored setting; `read` turns what is stored (possibly from an older version, or nothing) into a value. */
export function useSetting<T>(key: string, read: (stored: unknown) => T): [T, (update: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState(() => read(loaded[key]))
  const current = useRef(value)
  const show = useCallback((next: T): void => {
    current.current = next
    setValue(next)
  }, [])
  useEffect(() => {
    const watch = (changed?: string): void => {
      if (changed === undefined || changed === key) show(read(loaded[key]))
    }
    watchers.add(watch)
    return () => void watchers.delete(watch)
    // read is a stable parser, as in every call
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, show])
  const set = useCallback(
    (update: T | ((current: T) => T)): void => {
      const next = typeof update === 'function' ? (update as (current: T) => T)(current.current) : update
      if (next === current.current) return
      loaded[key] = next
      show(next)
      window.api.setSetting(key, next).catch((e) => console.error(`saving setting ${key}`, e))
    },
    [key, show]
  )
  return [value, set]
}

export const storedSetting = (key: string): unknown => loaded[key]

/** Changes a stored setting from outside the components that show it, and updates them. */
export function updateSetting<T>(key: string, read: (stored: unknown) => T, update: (current: T) => T): void {
  const current = read(loaded[key])
  const next = update(current)
  if (next === current) return
  loaded[key] = next
  window.api.setSetting(key, next).catch((e) => console.error(`saving setting ${key}`, e))
  watchers.forEach((watch) => watch(key))
}
