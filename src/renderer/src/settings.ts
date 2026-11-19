import { useState, useSyncExternalStore } from 'react'
import { DEFAULT_AI, type AiSettings, type AiChange } from '../../shared/ai'
import { resetAssistant } from './assistant'

// App-wide settings live in the database (see `window.api.settings`). They are read once at startup,
// so the first render already uses them, and each change is written back right away.

let loaded: Record<string, unknown> = {}

export async function loadSettings(): Promise<void> {
  try {
    loaded = await window.api.settings()
  } catch {
    // the defaults are used
  }
}

/** A stored setting; `read` turns what is stored (possibly from an older version, or nothing) into a value. */
export function useSetting<T>(key: string, read: (stored: unknown) => T): [T, (update: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState(() => read(loaded[key]))
  const set = (update: T | ((current: T) => T)): void =>
    setValue((current) => {
      const next = typeof update === 'function' ? (update as (current: T) => T)(current) : update
      loaded[key] = next
      window.api.setSetting(key, next).catch((e) => console.error(`saving setting ${key}`, e))
      return next
    })
  return [value, set]
}

const aiListeners = new Set<() => void>()
const aiSnapshot = () => (loaded.aiProviders as AiSettings | undefined) ?? DEFAULT_AI
export function useAiSettings(): AiSettings {
  return useSyncExternalStore((listener) => {
    aiListeners.add(listener)
    return () => aiListeners.delete(listener)
  }, aiSnapshot)
}

export async function configureAi(change: AiChange): Promise<AiSettings> {
  const previous = aiSnapshot()
  const next = await window.api.configureAi(change)
  loaded.aiProviders = next
  if (previous.active !== next.active || previous.enabled !== next.enabled) resetAssistant()
  for (const listener of aiListeners) listener()
  return next
}
