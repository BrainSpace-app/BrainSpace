import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SyncStatus } from '../shared/sync'
import { SYNC_SETTING, SyncCore, type SyncPlatform } from '../sync/controller'
import type { Files } from '../sync/files'
import { folderFiles } from '../sync/folder'
import type { SyncMedia } from '../sync/transport'
import { webdavFiles } from '../sync/webdav'
import type { Store } from './db'
import type { MediaStore } from './media'
import type { Service } from './service'
import type { PluginSyncHost } from './pluginSync'
import type { SecretStore } from './secrets'
import { openDatabase } from './sqlite'

// The sync on the desktop: the controller (sync/controller.ts) with Node's file system, the media folder and the
// system's keychain.

export { SYNC_SETTING }

const mediaFiles = (media: MediaStore): SyncMedia => ({
  has: (name) => {
    const path = media.path(name)
    return !!path && existsSync(path)
  },
  read: (name) => {
    const path = media.path(name)
    return path && existsSync(path) ? new Uint8Array(readFileSync(path)) : null
  },
  write: (name, data) => {
    const path = media.path(name)
    if (path) writeFileSync(path, data)
  }
})

/**
 * Takes the sync out of a copy of the database: its secrets, and its state, which belongs to this installation
 * (a copy restored elsewhere must not write to the target as this device).
 */
export function scrubBackup(file: string): void {
  const db = openDatabase(file, { fileMustExist: true })
  try {
    db.prepare(`DELETE FROM settings WHERE key = ?`).run(SYNC_SETTING)
    db.exec(`DELETE FROM sync_log; DELETE FROM sync_docs; DELETE FROM sync_dirty; UPDATE sync_state SET tracking = 0, applying = 0`)
  } finally {
    db.close()
  }
}

export interface SyncDeps {
  store: Store
  service: Service
  media: MediaStore
  /** Where the copy of the database made before the first sync goes. */
  backupDir: string
  /** Tells the window the status. */
  emit: (status: SyncStatus) => void
  /** Tells the window that data changed. */
  changed: () => void
  /** The system's keychain for the vault key and a WebDAV password; without one they stay in the settings. */
  secrets?: SecretStore | null
  clock?: () => number
  /** The sync targets of plug-ins. */
  pluginTargets?: PluginSyncHost
  /** For tests. */
  fetch?: typeof fetch
}

function desktopPlatform(deps: SyncDeps): SyncPlatform {
  const clock = deps.clock ?? Date.now
  return {
    files: (target): Files => (target.kind === 'folder' ? folderFiles(target.path) : webdavFiles({ ...target, fetch: deps.fetch })),
    folder: {
      exists: (path) => Promise.resolve(existsSync(path)),
      isEmpty: (path) => Promise.resolve(readdirSync(path).filter((name) => !name.startsWith('.')).length === 0),
      child: (path, name) => join(path, name),
      make: (path) => {
        mkdirSync(path, { recursive: true })
        return Promise.resolve()
      }
    },
    media: mediaFiles(deps.media),
    secrets: deps.secrets,
    pluginTargets: deps.pluginTargets,
    backUp: async () => {
      mkdirSync(deps.backupDir, { recursive: true })
      const copy = join(deps.backupDir, `before-sync-${new Date(clock()).toISOString().replace(/[:.]/g, '-')}.db`)
      await deps.store.backup(copy)
      scrubBackup(copy)
    }
  }
}

export class SyncController extends SyncCore {
  constructor(deps: SyncDeps) {
    super({ store: deps.store, service: deps.service, platform: desktopPlatform(deps), emit: deps.emit, changed: deps.changed, clock: deps.clock })
  }
}
