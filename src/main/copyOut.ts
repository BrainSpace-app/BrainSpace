import { cpSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { leftOutOf, type SharedSpaceMount } from '../shared/sharedSpaces'
import type { Notes } from './notes'

export function copyOut(notes: Notes, shared: readonly SharedSpaceMount[], path: string, target: string): void {
  const leftOut = leftOutOf(shared, path)
  const pathOf = (file: string): string => relative(notes.root, file).split(sep).join('/')
  cpSync(notes.absolute(path), target, { recursive: true, errorOnExist: true, force: false, filter: (file) => !leftOut(pathOf(file)) })
}
