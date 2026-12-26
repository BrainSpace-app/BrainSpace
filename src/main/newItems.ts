import { existsSync, statSync } from 'node:fs'
import { nameProblem, NOTE_EXTENSION } from '../shared/notes'
import type { Notes } from './notes'

type Kind = 'folder' | 'note'
export interface NewItem {
  path: string
  kind?: Kind
  text?: string
}

export interface PlannedItem {
  kind: Kind
  folder: string
  name: string
  path: string
  topLevel: string
  text: string
  exists: boolean
}

interface Place {
  path: string
  name: string
  kind: Kind | null
}

const inFolder = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)
const partsOf = (path: string): string[] => path.split('/').filter(Boolean)
const sameFileKey = (path: string): string => path.normalize('NFC').toLowerCase()

export function planNewItems(notes: Pick<Notes, 'absolute'>, base: string, items: readonly NewItem[], skipExisting: boolean): PlannedItem[] {
  const planned = new Map<string, Place>()
  const kindOnDisk = (path: string): Kind | null => {
    const file = notes.absolute(path)
    if (!existsSync(file)) return null
    return statSync(file).isDirectory() ? 'folder' : 'note'
  }
  const placeOf = (folder: string, given: string, extension = ''): Place => {
    const name = given.trim()
    if (!name) throw new Error('Not a path: a name is blank; nothing was made')
    for (const candidate of [given, name]) {
      const path = inFolder(folder, candidate + extension)
      const kind = kindOnDisk(path)
      if (kind) return { path, name: candidate, kind }
    }
    const path = inFolder(folder, name + extension)
    return planned.get(sameFileKey(path)) ?? { path, name, kind: null }
  }
  const plan = (place: Place, kind: Kind): void => {
    const problem = nameProblem(place.name, kind === 'note')
    if (problem) throw new Error(`"${place.name}": ${problem}; nothing was made`)
    planned.set(sameFileKey(place.path), { ...place, kind })
  }
  const planFolder = (start: string, parts: readonly string[]): string =>
    parts.reduce((folder, part) => {
      const place = placeOf(folder, part)
      if (place.kind === 'note') throw new Error(`"${place.path}" is a file, not a folder; nothing was made`)
      if (!place.kind) plan(place, 'folder')
      return place.path
    }, start)

  const baseFolder = planFolder('', partsOf(base))
  const depth = partsOf(baseFolder).length + 1
  return items.map((item) => {
    const kind = item.kind ?? 'note'
    const parts = partsOf(item.path)
    const given = parts.pop()
    if (!given) throw new Error(`Not a path: "${item.path}"; nothing was made`)
    const folder = planFolder(baseFolder, parts)
    const place = placeOf(folder, given, kind === 'note' ? NOTE_EXTENSION : '')
    const exists = place.kind !== null
    if (exists && !skipExisting) throw new Error(`"${place.path}" exists already, or is in the list twice; nothing was made`)
    if (!exists) plan(place, kind)
    return { kind, folder, name: place.name, path: place.path, topLevel: partsOf(place.path).slice(0, depth).join('/'), text: item.text ?? '', exists }
  })
}
