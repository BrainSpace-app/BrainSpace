import { existsSync, statSync } from 'node:fs'
import { nameProblem, NOTE_EXTENSION } from '../shared/notes'
import type { Notes } from './notes'

type Kind = 'folder' | 'note'
export interface NewItem {
  path: string
  kind?: Kind
  text?: string
}

export function checkNewItems(notes: Pick<Notes, 'absolute'>, base: string, items: readonly NewItem[], skipExisting: boolean): void {
  const planned = new Map<string, Kind>()
  const kindAt = (path: string): Kind | null => {
    const file = notes.absolute(path)
    if (existsSync(file)) return statSync(file).isDirectory() ? 'folder' : 'note'
    return planned.get(path) ?? null
  }
  const checkName = (name: string, kind: Kind): void => {
    const problem = nameProblem(name, kind === 'note')
    if (problem) throw new Error(`"${name}": ${problem}; nothing was made`)
  }
  const planFolder = (parts: readonly string[]): string => {
    let at = ''
    for (const part of parts) {
      const next = at ? `${at}/${part}` : part
      const there = kindAt(next)
      if (there === 'note') throw new Error(`"${next}" is a file, not a folder; nothing was made`)
      if (!there) {
        checkName(part, 'folder')
        planned.set(next, 'folder')
      }
      at = next
    }
    return at
  }
  const partsOf = (path: string): string[] => path.split('/').filter(Boolean)

  planFolder(partsOf(base))
  for (const item of items) {
    const kind = item.kind ?? 'note'
    const parts = partsOf(item.path)
    const name = parts.at(-1)
    if (!name) throw new Error(`Not a path: "${item.path}"; nothing was made`)
    const folder = planFolder([...partsOf(base), ...parts.slice(0, -1)])
    const path = `${folder ? `${folder}/` : ''}${name}${kind === 'folder' ? '' : NOTE_EXTENSION}`
    if (kindAt(path)) {
      if (!skipExisting) throw new Error(`"${path}" exists already, or is in the list twice; nothing was made`)
      continue
    }
    checkName(name, kind)
    planned.set(path, kind)
  }
}
