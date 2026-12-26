import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, type watch } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FolderWatch } from '../folderWatch'

class FakeWatcher extends EventEmitter {
  close = vi.fn()
}

let dir: string
let folder: string
let watchers: { watcher: FakeWatcher; tell: (path: string | null) => void }[]
const fake = ((_path: string, _options: object, listener: (event: string, path: string | null) => void) => {
  const watcher = new FakeWatcher()
  watchers.push({ watcher, tell: (path) => listener('rename', path) })
  return watcher
}) as unknown as typeof watch

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'folder-watch-'))
  folder = join(dir, 'notes')
  mkdirSync(folder)
  watchers = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('stays the same until something in the folder changes', () => {
  const folderWatch = new FolderWatch('darwin', fake)
  const first = folderWatch.version(folder)
  expect(first).not.toBeNull()
  expect(folderWatch.version(folder)).toBe(first)
  watchers[0].tell('Algebra/Plan.md')
  expect(folderWatch.version(folder)).not.toBe(first)
  expect(watchers).toHaveLength(1)
})

it('leaves out hidden files, and counts a change without a name', () => {
  const folderWatch = new FolderWatch('darwin', fake)
  const first = folderWatch.version(folder)
  watchers[0].tell('Algebra/.DS_Store')
  watchers[0].tell('.pdf-annotations\\a.json')
  expect(folderWatch.version(folder)).toBe(first)
  watchers[0].tell(null)
  expect(folderWatch.version(folder)).not.toBe(first)
})

it('watches anew when another folder is chosen or takes the place of the old one', () => {
  const folderWatch = new FolderWatch('darwin', fake)
  const first = folderWatch.version(folder)
  renameSync(folder, join(dir, 'moved'))
  expect(folderWatch.version(folder)).toBeNull()
  expect(watchers[0].watcher.close).toHaveBeenCalled()
  mkdirSync(folder)
  const again = folderWatch.version(folder)
  expect(again).not.toBeNull()
  expect(again).not.toBe(first)
  expect(folderWatch.version(join(dir, 'moved'))).not.toBe(again)
  expect(watchers).toHaveLength(3)
})

it('knows nothing where a tree cannot be watched, and starts again after an error', () => {
  expect(new FolderWatch('linux', fake).version(folder)).toBeNull()
  const failing = (() => {
    throw new Error('no watcher')
  }) as unknown as typeof watch
  expect(new FolderWatch('darwin', failing).version(folder)).toBeNull()

  const folderWatch = new FolderWatch('darwin', fake)
  const first = folderWatch.version(folder)
  watchers[0].watcher.emit('error', new Error('gone'))
  expect(folderWatch.version(folder)).not.toBe(first)
  expect(watchers).toHaveLength(2)
})

it.runIf(process.platform === 'darwin')('notices a file made deep in the real folder', async () => {
  mkdirSync(join(folder, 'a', 'b'), { recursive: true })
  const folderWatch = new FolderWatch()
  await new Promise((resolve) => setTimeout(resolve, 300))
  const first = folderWatch.version(folder)
  await new Promise((resolve) => setTimeout(resolve, 300))
  writeFileSync(join(folder, 'a', 'b', 'New.md'), 'x')
  await vi.waitFor(() => expect(folderWatch.version(folder)).not.toBe(first), 5000)
  folderWatch.stop()
})
