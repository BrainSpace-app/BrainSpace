import { randomBytes } from 'node:crypto'
import { link, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { FileExists, type Files } from './files'

const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code
const missing = (e: unknown): boolean => code(e) === 'ENOENT' || code(e) === 'ENOTDIR'
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS'])

const exists = async (file: string): Promise<boolean> => {
  try {
    await lstat(file)
    return true
  } catch (e) {
    if (missing(e)) return false
    throw e
  }
}

const TEMPORARY = '.tmp-'
/** Older than this, a temporary file is one a crash left behind. */
const LEFT_BEHIND_MS = 60 * 60 * 1000

async function removeLeftBehind(dir: string): Promise<void> {
  const before = Date.now() - LEFT_BEHIND_MS
  for (const name of await readdir(dir)) {
    if (!name.startsWith(TEMPORARY)) continue
    const file = join(dir, name)
    try {
      if ((await lstat(file)).mtimeMs < before) await rm(file, { force: true })
    } catch (e) {
      if (!missing(e)) throw e
    }
  }
}

/** Puts the finished temporary file under the name `file`, unless a file has that name already. */
async function createFrom(temporary: string, file: string, path: string): Promise<void> {
  try {
    await link(temporary, file)
    return
  } catch (e) {
    if (code(e) === 'EEXIST') throw new FileExists(path)
    if (!NO_HARD_LINKS.has(code(e) ?? '')) throw e
  }
  // Some FUSE and cloud folders have no hard links. Looking first leaves a short race with a writer on this
  // computer, but unlike an exclusive create a reader still never finds half a file.
  if (await exists(file)) throw new FileExists(path)
  await rename(temporary, file)
}

/** The files of a sync target in a folder on this computer, e.g. one that iCloud Drive or Dropbox keeps in sync. */
export function folderFiles(root: string): Files {
  const at = (path: string): string => join(root, ...path.split('/'))
  const tidied = new Set<string>()
  return {
    async list(dir) {
      try {
        return (await readdir(at(dir))).filter((name) => !name.startsWith('.'))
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
    async write(path, data, options = {}) {
      const file = at(path)
      const dir = dirname(file)
      await mkdir(dir, { recursive: true })
      if (!tidied.has(dir)) {
        tidied.add(dir)
        await removeLeftBehind(dir)
      }
      // under another name first: neither a reader here nor the cloud client finds half a file under the real one
      const temporary = join(dir, `${TEMPORARY}${randomBytes(6).toString('hex')}`)
      await writeFile(temporary, data)
      try {
        if (options.replace) await rename(temporary, file)
        else await createFrom(temporary, file, path)
      } finally {
        await rm(temporary, { force: true })
      }
    },
    async remove(path) {
      await rm(at(path), { force: true })
    }
    // no watching: a recursive watcher fails hard when the folder is moved or deleted, and is not available
    // everywhere. Listing the folder is cheap, so the app looks into it often instead (main/sync.ts).
  }
}
