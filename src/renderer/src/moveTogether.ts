import type { DeckInfo } from '../../shared/api'
import { parentPath } from '../../shared/notes'
import { reloadNoteContents } from './noteContents'
import { notesChanged, rereadOpenNote, saveOpenNote } from './noteSession'
import type { Chosen } from './treeSelection'
import { errorMessage, plural, type Notify } from './util'

export interface Relocation {
  from: string
  to: string
}

interface MoveTogether {
  items: readonly Chosen[]
  folder: string
  title: string
  decks: readonly DeckInfo[]
  reload: () => Promise<void>
  onNoteMoved: (from: string, to: string) => void
  onRelocated?: (moves: readonly Relocation[]) => void
  notify: Notify
  say?: (moved: number) => string | null
}

type Back = () => Promise<Relocation | null>

const relocate = async (from: string, folder: string): Promise<Relocation> => ({ from, to: await window.api.moveNote(from, folder) })

async function moveOne(item: Chosen, folder: string, decks: readonly DeckInfo[]): Promise<{ move: Relocation | null; back: Back }> {
  if (item.kind !== 'deck') {
    const move = await relocate(item.path, folder)
    return { move, back: () => relocate(move.to, parentPath(item.path)) }
  }
  const deck = decks.find((one) => one.id === item.id)
  const parentId = deck?.parentId ?? null
  await window.api.moveDeckToFolder(item.id, folder || null)
  return {
    move: null,
    back: async () => {
      if (parentId === null) await window.api.moveDeckToFolder(item.id, deck?.folderPath ?? null)
      else await window.api.moveDeck(item.id, parentId)
      return null
    }
  }
}

export async function moveTogether({ items, folder, title, decks, reload, onNoteMoved, onRelocated, notify, say }: MoveTogether): Promise<void> {
  const refresh = async (moves: readonly Relocation[]): Promise<void> => {
    if (moves.length) onRelocated?.(moves)
    await Promise.all([reloadNoteContents(), reload()])
    for (const { from, to } of moves) onNoteMoved(from, to)
    await rereadOpenNote()
    notesChanged()
  }
  const work = async (steps: readonly (() => Promise<Relocation | null>)[]): Promise<unknown> => {
    const moves: Relocation[] = []
    let failure: unknown = null
    try {
      await saveOpenNote()
      for (const step of steps) {
        const move = await step()
        if (move) moves.push(move)
      }
    } catch (e) {
      failure = e
    }
    await refresh(moves).catch((e: unknown) => (failure ??= e))
    return failure
  }
  const backs: Back[] = []
  const failure = await work(
    items.map((item) => async () => {
      const { move, back } = await moveOne(item, folder, decks)
      backs.push(back)
      return move
    })
  )
  const undo = async (): Promise<void> => {
    const problem = await work([...backs].reverse())
    if (problem !== null) throw new Error(errorMessage(problem))
  }
  const moved = plural(backs.length, 'item')
  if (failure === null) return notify(say?.(backs.length) ?? `Moved ${moved} ${folder ? `into “${title}”` : 'to the top level'}`, 'ok', undo)
  if (backs.length) notify(`Moved only ${moved}: ${errorMessage(failure)}`, 'error', undo)
  else notify(errorMessage(failure), 'error')
}
