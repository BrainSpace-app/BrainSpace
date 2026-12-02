import { FileExists, type Files } from '../sync/files'

// A sync target a plug-in provides (`syncTargets` in its manifest): the storage operations of `Files` answered by the
// plug-in's script through the handler `sync.target(targetId, op, args)`:
//
//   list   { prefix }          -> [{ path, size, modified }]   the files whose path starts with the prefix ("" or "dir/"), below it too
//   read   { path }            -> { base64 }                   { base64: null } when the file does not exist
//   write  { path, base64 }    -> {}                           replaces the file when it exists
//   delete { path }            -> {}                           nothing happens when the file does not exist
//
// Paths are relative with `/`; the app checks everything that comes back. No Electrobun import.

export const SYNC_TARGET_POINT = 'sync.target'

/** The most a plug-in's target holds in one file, either way. */
export const MAX_SYNC_FILE_BYTES = 64 * 1024 * 1024
const MAX_PATH_CHARS = 512
const MAX_LISTED = 100_000
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

export type SyncTargetOp = 'list' | 'read' | 'write' | 'delete'

/** What the sync needs of the plug-ins. */
export interface PluginSyncHost {
  /** The plug-in's target, or null when no installed plug-in offers it. */
  describe(pluginId: string, targetId: string): { pluginName: string; label: string; live: boolean } | null
  call(pluginId: string, targetId: string, op: SyncTargetOp, args: Record<string, unknown>): Promise<unknown>
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The path when it is relative, with `/`, and without empty, `.` or `..` parts; else an error. */
export function checkSyncPath(path: unknown): string {
  if (
    typeof path !== 'string' ||
    !path ||
    path.length > MAX_PATH_CHARS ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.startsWith('/') ||
    /^[a-z]:/i.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(`“${String(path).slice(0, 80)}” is not a path inside the sync target`)
  }
  return path
}

export function decodeBase64(value: unknown): Uint8Array {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !BASE64.test(value)) throw new Error('the file is not valid base64')
  if ((value.length / 4) * 3 > MAX_SYNC_FILE_BYTES + 2) throw new Error(`the file is larger than ${MAX_SYNC_FILE_BYTES / 1024 / 1024} MB`)
  return new Uint8Array(Buffer.from(value, 'base64'))
}

const WHAT: Record<SyncTargetOp, string> = { list: 'listing a folder', read: 'reading a file', write: 'writing a file', delete: 'removing a file' }

export interface PluginFilesOptions {
  /** For the error messages: the plug-in's name and the target's label. */
  name: string
  call: (op: SyncTargetOp, args: Record<string, unknown>) => Promise<unknown>
}

/** The files of a plug-in's sync target; its failures and bad answers become errors that say where they came from. */
export function pluginFiles({ name, call }: PluginFilesOptions): Files {
  const ask = async <T>(op: SyncTargetOp, args: Record<string, unknown>, check: (answer: unknown) => T): Promise<T> => {
    try {
      return check(await call(op, args))
    } catch (e) {
      throw new Error(`The sync target ${name} failed when ${WHAT[op]}: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
  const empty = (answer: unknown): void => {
    if (answer !== null && answer !== undefined && !isObject(answer)) throw new Error('it answered with something the app cannot use')
  }
  const read = (path: string): Promise<Uint8Array | null> =>
    ask('read', { path }, (answer) => {
      if (!isObject(answer)) throw new Error('it answered with something the app cannot use')
      return answer.base64 === null || answer.base64 === undefined ? null : decodeBase64(answer.base64)
    })

  return {
    async list(dir) {
      const prefix = dir ? `${checkSyncPath(dir)}/` : ''
      return ask('list', { prefix }, (answer) => {
        if (!Array.isArray(answer)) throw new Error('it did not answer with a list')
        if (answer.length > MAX_LISTED) throw new Error('it listed too many files')
        const names = new Set<string>()
        for (const entry of answer) {
          if (!isObject(entry) || typeof entry.size !== 'number' || !(entry.size >= 0)) throw new Error('it listed a file without a size')
          const path = checkSyncPath(entry.path)
          if (!path.startsWith(prefix) || path.length === prefix.length) throw new Error(`it listed ${path}, which is not below ${prefix || 'the root'}`)
          names.add(path.slice(prefix.length).split('/')[0])
        }
        return [...names]
      })
    },
    read: (path) => read(checkSyncPath(path)),
    async write(path, data, options = {}) {
      checkSyncPath(path)
      if (data.length > MAX_SYNC_FILE_BYTES) throw new Error(`The file ${path} is larger than ${MAX_SYNC_FILE_BYTES / 1024 / 1024} MB, which a sync target of a plug-in may hold.`)
      // the plug-in has no "only if new": looking first leaves a short race with another device
      if (!options.replace && (await read(path))) throw new FileExists(path)
      await ask('write', { path, base64: Buffer.from(data).toString('base64') }, empty)
    },
    async remove(path) {
      await ask('delete', { path: checkSyncPath(path) }, empty)
    }
  }
}
