import { useSyncExternalStore } from 'react'
import type { DeckInfo } from '../../shared/api'
import type { WorkingOn } from '../../shared/spaceActivity'

export type HistoryOf = { name: string } & ({ path: string } | { deckId: number })

export interface OpenActivity {
  space: string
  item: HistoryOf | null
  from: HTMLElement | null
}

export interface ActivityState {
  unseen: Readonly<Record<string, number>>
  versions: Readonly<Record<string, number>>
  workers: readonly WorkingOn[]
  decks: readonly DeckInfo[]
  opened: OpenActivity | null
}

const EMPTY: ActivityState = { unseen: {}, versions: {}, workers: [], decks: [], opened: null }

let state = EMPTY
let unseenLoad = 0
const listeners = new Set<() => void>()

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function change(next: Partial<ActivityState>): void {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useActivity<T>(select: (state: ActivityState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

export const resetActivity = (): void => {
  unseenLoad++
  change(EMPTY)
}

export const openActivity = (opened: OpenActivity): void => change({ opened })

export const closeActivity = (): void => change({ opened: null })

export const knowDecks = (decks: readonly DeckInfo[]): void => change({ decks })

export const knowWorkers = (workers: readonly WorkingOn[]): void => {
  if (!same(state.workers, workers)) change({ workers })
}

export const activityChanged = (space: string): void =>
  change({ versions: { ...state.versions, [space]: (state.versions[space] ?? 0) + 1 } })

export async function loadUnseen(): Promise<void> {
  const load = ++unseenLoad
  const list = await window.api.spaceActivityUnseen().catch(() => null)
  if (load !== unseenLoad || !list) return
  const unseen = Object.fromEntries(list.map(({ path, count }) => [path, count]))
  if (!same(state.unseen, unseen)) change({ unseen })
}

export async function markSeen(space: string): Promise<void> {
  change({ unseen: { ...state.unseen, [space]: 0 } })
  await window.api.spaceActivitySeen(space).catch(() => {})
  await loadUnseen()
}
