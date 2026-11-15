import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Files } from './files'

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR'

/** The files of a sync target in a folder on this computer, e.g. one that iCloud Drive or Dropbox keeps in sync. */
export function folderFiles(root: string): Files {
  const at = (path: string): string => join(root, ...path.split('/'))
  return {
    async list(dir) {
      try {
        return await readdir(at(dir))
      } catch (e) {
        if (missing(e)) return []
        throw e
      }
    },
    async read(path) {
      try {
        return new Uint8Array(await readFile(at(path)))
      } catch (e) {
        if (missing(e)) return null
        throw e
      }
    },
    async write(path, data) {
      const file = at(path)
      await mkdir(dirname(file), { recursive: true })
      // under another name first: neither a reader here nor the cloud client finds half a file under the real one
      const temporary = join(dirname(file), `.tmp-${randomBytes(6).toString('hex')}`)
      await writeFile(temporary, data)
      await rename(temporary, file)
    },
    async remove(path) {
      await rm(at(path), { force: true })
    }
    // no watching: a recursive watcher fails hard when the folder is moved or deleted, and is not available
    // everywhere. Listing the folder is cheap, so the app looks into it often instead (main/sync.ts).
  }
}
