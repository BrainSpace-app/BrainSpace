import { expect, it, vi } from 'vitest'
import { ChangeLog } from '../changeLog'
import type { LibraryHost, LibraryItem } from '../library'

const item: LibraryItem = { path: 'A.md', kind: 'note', fileId: '1', modified: 1, size: 1 }
const watched = (host: Partial<LibraryHost>): { log: ChangeLog; host: LibraryHost } => {
  const log = new ChangeLog()
  return { log, host: log.watching(host as LibraryHost) }
}

it('names a note that was written again, once, and leaves the tree alone', () => {
  const { log, host } = watched({ write: () => item })
  host.write('A.md', new Uint8Array(), item)
  host.write('A.md', new Uint8Array(), item)
  expect(log.take()).toEqual({ cards: false, settings: false, tree: false, written: ['A.md'] })
  expect(log.take()).toBeNull()
})

it('tells of the tree when a file is new, moved or gone', () => {
  const { log, host } = watched({ write: () => item, move: vi.fn(), trash: () => Promise.resolve(true) as never })
  host.write('A.md', new Uint8Array(), null)
  expect(log.take()).toMatchObject({ tree: true, written: ['A.md'] })
  host.move('A.md', 'B.md')
  expect(log.take()).toMatchObject({ tree: true, written: [] })
  void host.trash('B.md')
  expect(log.take()).toMatchObject({ tree: true })
})

it('tells nothing of a write that did not happen', () => {
  const { log, host } = watched({ write: () => null })
  host.write('A.md', new Uint8Array(), item)
  expect(log.take()).toBeNull()
})

it('tells cards and settings apart', () => {
  const setSetting = vi.fn()
  const { log, host } = watched({ setSetting })
  host.setSetting('spaces', {})
  expect(setSetting).toHaveBeenCalledWith('spaces', {})
  expect(log.take()).toEqual({ cards: false, settings: true, tree: false, written: [] })
  log.noteCards()
  expect(log.take()).toEqual({ cards: true, settings: false, tree: false, written: [] })
})
