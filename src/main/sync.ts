import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import type { DataChange } from '../shared/dataChange'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { APPLE_CALENDAR_SETTING } from '../shared/appleCalendar'
import { SHARED_SPACES_SETTING, type SharedSpaceSummary } from '../shared/sharedSpaces'
import type { SyncPresence, SyncStatus } from '../shared/sync'
import { SYNC_SETTING, SyncCore, type SignInListener, type SyncLibrary, type SyncPlatform } from '../sync/controller'
import type { KeepDeck } from '../sync/engine'
import type { Files } from '../sync/files'
import { folderFiles } from '../sync/folder'
import { KEEP_RELEASED } from '../sync/rows'
import type { SyncMedia } from '../sync/transport'
import { webdavFiles } from '../sync/webdav'
import type { Store } from './db'
import { MCP_SETTING } from '../shared/mcpTools'
import { EXTENSION, packDeck, writeDeckFile } from './deckFile'
import type { MediaStore } from './media'
import { safeName } from './notes'
import type { PluginSyncHost } from './pluginSync'
import type { SecretStore } from './secrets'
import type { Service } from './service'
import { openDatabase } from './sqlite'

// The sync on the desktop: the controller (sync/controller.ts) with Node's file system, the media folder, the
// system's keychain and a loopback address for a sync server's sign-in page to send the browser back to.

export { SYNC_SETTING }

const mediaFiles = (media: MediaStore): SyncMedia => ({
  has: (name) => {
    const path = media.path(name)
    return !!path && existsSync(path)
  },
  size: (name) => {
    const path = media.path(name)
    return path ? (statSync(path, { throwIfNoEntry: false })?.size ?? null) : null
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
 * (a copy restored elsewhere must not write to the target as this device). Takes out the MCP server's token too.
 */
export function scrubBackup(file: string): void {
  const db = openDatabase(file, { fileMustExist: true })
  try {
    db.prepare(`DELETE FROM settings WHERE key IN (?, ?, ?, ?)`).run(SYNC_SETTING, MCP_SETTING, APPLE_CALENDAR_SETTING, SHARED_SPACES_SETTING)
    db.exec(KEEP_RELEASED)
    db.exec(`DELETE FROM sync_log; DELETE FROM sync_docs; DELETE FROM sync_cursors; DELETE FROM sync_sent; DELETE FROM sync_dirty; DELETE FROM sync_unsent; DELETE FROM sync_files; DELETE FROM sync_values; DELETE FROM sync_roots; DELETE FROM sync_images; DELETE FROM sync_mounts; DELETE FROM sync_names; DELETE FROM sync_homes; DELETE FROM sync_owners; UPDATE sync_state SET tracking = 0, applying = 0`)
  } finally {
    db.close()
  }
}

const SIGNED_IN_PAGE = `<!doctype html><meta charset="utf-8"><title>BrainSpace</title>
<body style="font: 16px system-ui, sans-serif; display: grid; place-items: center; min-height: 90vh; color-scheme: light dark">
<p>Signed in. You can close this window and go back to BrainSpace.</p>`

async function listenOnLoopback(): Promise<SignInListener> {
  let accept: (answer: URLSearchParams) => boolean = () => false
  const server = createServer((request, response) => {
    const at = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (at.pathname !== '/callback' || !accept(at.searchParams)) {
      response.writeHead(400).end('This is not the answer BrainSpace is waiting for.')
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(SIGNED_IN_PAGE)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    redirect: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`,
    onAnswer: (handle) => void (accept = handle),
    close: () => void server.close()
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
  changed: (change?: DataChange) => void
  /** Tells the window that another member of a shared deck sent presence: who edits what right now. */
  onPresence?: (presence: SyncPresence) => void
  onSharedSpaces?: (spaces: SharedSpaceSummary[]) => void
  onSpaceActivity?: (space: string) => void
  onLiveNote?: (session: string) => void
  /**
   * Shows a sync server's sign-in page in a window of the app; `onClosed` is called when the user closes it.
   * Returns how to close it.
   */
  openLogin?: (url: string, onClosed: () => void) => () => void
  /** Opens an address in the system's browser, to sign in there instead. */
  openExternal?: (url: string) => void
  showApp?: () => void
  /** This device's name, sent to a sync server with the sign-in and its renewals, to name it in the account's sign-ins. */
  deviceName?: () => string
  /** The system's keychain for the vault keys, sign-ins and WebDAV passwords; without one they stay in the settings. */
  secrets?: SecretStore | null
  clock?: () => number
  library?: SyncLibrary
  spaceFolders?: SyncPlatform['spaceFolders']
  trash?: (file: string) => Promise<unknown>
  /** The sync targets of plug-ins. */
  pluginTargets?: PluginSyncHost
  /** For tests. */
  fetch?: typeof fetch
}

export function deckKeeper({ store, media, backupDir, trash, clock }: Pick<SyncDeps, 'store' | 'media' | 'backupDir' | 'trash' | 'clock'>): KeepDeck {
  return (deckId) => {
    const packed = packDeck(store, media, deckId, { progress: true }, 'BrainSpace', (clock ?? Date.now)())
    const folder = join(backupDir, 'deleted-decks', crypto.randomUUID())
    const file = join(folder, `${safeName(packed.manifest.name, 'Deck')}.${EXTENSION}`)
    mkdirSync(folder, { recursive: true })
    writeFileSync(file, writeDeckFile(packed))
    return async () => {
      if (!trash) return
      try {
        await trash(file)
      } catch (e) {
        throw new Error(`a copy is in ${file} (${e instanceof Error ? e.message : String(e)})`, { cause: e })
      }
      if (!readdirSync(folder).length) rmdirSync(folder)
    }
  }
}

function desktopPlatform(deps: SyncDeps): SyncPlatform {
  const clock = deps.clock ?? Date.now
  return {
    files: (target, measured): Files => (target.kind === 'folder' ? folderFiles(target.path) : webdavFiles({ ...target, fetch: measured ? measured(deps.fetch ?? fetch) : deps.fetch })),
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
    library: deps.library,
    spaceFolders: deps.spaceFolders,
    keepDeck: deckKeeper(deps),
    backUp: async () => {
      mkdirSync(deps.backupDir, { recursive: true })
      const copy = join(deps.backupDir, `before-sync-${new Date(clock()).toISOString().replace(/[:.]/g, '-')}.db`)
      await deps.store.backup(copy)
      scrubBackup(copy)
    },
    listenForSignIn: listenOnLoopback
  }
}

export class SyncController extends SyncCore {
  constructor(deps: SyncDeps) {
    const { store, service, emit, changed, onPresence, onSharedSpaces, onSpaceActivity, onLiveNote, openLogin, openExternal, showApp, deviceName, clock, fetch } = deps
    super({ store, service, platform: desktopPlatform(deps), emit, changed, onPresence, onSharedSpaces, onSpaceActivity, onLiveNote, openLogin, openExternal, showApp, deviceName, clock, fetch })
  }
}
