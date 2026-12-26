import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SyncStatus } from '../../shared/sync'
import { Store } from '../db'
import { MediaStore } from '../media'
import { Service } from '../service'
import { MemorySecrets, type SecretStore } from '../secrets'
import { createVault } from '../../sync/crypto'
import { folderFiles } from '../../sync/folder'
import type { PluginSyncHost, SyncTargetOp } from '../pluginSync'
import { readDeckFile } from '../deckFile'
import { deckKeeper, scrubBackup, SYNC_SETTING, SyncController } from '../sync'

let dir: string
let cloud: string
let open: { store: Store; sync: SyncController }[]

interface Device {
  name: string
  store: Store
  service: Service
  media: MediaStore
  sync: SyncController
  statuses: SyncStatus[]
  changes: number
}

function device(name: string, secrets?: SecretStore, pluginTargets?: PluginSyncHost): Device {
  const store = new Store(join(dir, `${name}.db`))
  const service = new Service(store)
  const media = new MediaStore(join(dir, `${name}-media`))
  const d: Device = { name, store, service, media, statuses: [], changes: 0, sync: null as unknown as SyncController }
  d.sync = new SyncController({ store, service, media, backupDir: join(dir, `${name}-backups`), secrets, pluginTargets, emit: (s) => d.statuses.push(s), changed: () => d.changes++ })
  open.push(d)
  return d
}

const fronts = (d: Device): string[] => d.service.searchCards('', null, 100).map((c) => c.front).sort()
const folder = (): { kind: 'folder'; path: string } => ({ kind: 'folder', path: cloud })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-synccontrol-'))
  cloud = join(dir, 'cloud')
  mkdirSync(cloud)
  open = []
})
afterEach(async () => {
  for (const d of open) {
    await d.sync.stop()
    d.store.close()
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('sync in the app', () => {
  it('is off until a target is connected, then syncs two devices through a folder', async () => {
    const a = device('a')
    expect(a.sync.status().cloud).toMatchObject({ target: null, state: 'off', pending: false })
    expect(a.sync.status().server).toMatchObject({ target: null, state: 'off', pending: false })
    a.service.addCard({ deckId: 1, front: 'hello', back: 'x', tags: '' })
    a.media.save('pic.png', new Uint8Array([1, 2, 3]))
    a.service.addCard({ deckId: 1, front: '<img src="pic.png">', back: 'x', tags: '' })

    expect(await a.sync.inspect(folder())).toEqual({ target: folder(), exists: false, encrypted: false })
    const connected = await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(connected.recoveryKey).toBeNull()
    expect(connected.status.cloud).toMatchObject({ target: folder(), encrypted: false, state: 'idle', error: null, pending: false })
    expect(connected.status.cloud.lastSync).toBeGreaterThan(0)

    const b = device('b')
    expect(await b.sync.inspect(folder())).toMatchObject({ exists: true, encrypted: false })
    await b.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(fronts(b)).toEqual(['<img src="pic.png">', 'hello'])
    expect(readdirSync(join(dir, 'b-media'))).toEqual(['pic.png'])
    expect(b.changes).toBe(1)

    b.service.addCard({ deckId: b.service.decks()[0].id, front: 'back to a', back: 'y', tags: '' })
    expect(b.sync.status().cloud.pending).toBe(true)
    await b.sync.now()
    expect(b.sync.status().cloud.pending).toBe(false)
    await a.sync.now()
    expect(fronts(a)).toEqual(['<img src="pic.png">', 'back to a', 'hello'])
    expect(a.statuses.some((s) => s.cloud.state === 'syncing')).toBe(true)
  })

  it('uses a BrainSpace folder inside a folder that holds other things', async () => {
    writeFileSync(join(cloud, 'holiday.jpg'), 'x')
    const a = device('a')
    const found = await a.sync.inspect(folder())
    expect(found).toEqual({ target: { kind: 'folder', path: join(cloud, 'BrainSpace') }, exists: false, encrypted: false })
    await a.sync.connect({ target: found.target, password: null, unencrypted: true })
    expect(readdirSync(cloud).sort()).toEqual(['BrainSpace', 'holiday.jpg'])
    // the next device is pointed at the outer folder too and finds the data
    expect(await device('b').sync.inspect(folder())).toEqual({ target: found.target, exists: true, encrypted: false })
  })

  it('encrypts with a password; another device joins with it or with the recovery key', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
    const { recoveryKey, status } = await a.sync.connect({ target: folder(), password: 'correct horse' })
    expect(status.cloud.encrypted).toBe(true)
    expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/)

    const b = device('b')
    expect(await b.sync.inspect(folder())).toMatchObject({ exists: true, encrypted: true })
    await expect(b.sync.connect({ target: folder(), password: null, unencrypted: true })).rejects.toThrow(/is encrypted/)
    await expect(b.sync.connect({ target: folder(), password: 'wrong' })).rejects.toThrow(/Wrong sync password/)
    expect(b.sync.status().cloud.target).toBeNull()
    await b.sync.connect({ target: folder(), password: 'correct horse' })
    expect(fronts(b)).toEqual(['secret'])

    const c = device('c')
    await c.sync.connect({ target: folder(), password: recoveryKey })
    expect(fronts(c)).toEqual(['secret'])

    await a.sync.changePassword('cloud', 'new one, much longer')
    const d = device('d')
    await expect(d.sync.connect({ target: folder(), password: 'correct horse' })).rejects.toThrow(/Wrong sync password/)
    await d.sync.connect({ target: folder(), password: 'new one, much longer' })
    expect(fronts(d)).toEqual(['secret'])
  })

  it('finishes a setup that stopped after the keys were written, and shows its recovery key', async () => {
    await createVault(folderFiles(cloud), 'correct horse battery')
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
    await expect(a.sync.connect({ target: folder(), password: 'another password' })).rejects.toThrow(/set up with another sync password/)
    const { recoveryKey, status } = await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    expect(status.cloud).toMatchObject({ encrypted: true, error: null })
    expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/)
    const b = device('b')
    await b.sync.connect({ target: folder(), password: recoveryKey })
    expect(fronts(b)).toEqual(['secret'])
  })

  it('syncs without encryption only when the user agreed, and asks for a long enough password', async () => {
    const a = device('a')
    await expect(a.sync.connect({ target: folder(), password: null })).rejects.toThrow(/not encrypted/)
    await expect(a.sync.connect({ target: folder(), password: 'short' })).rejects.toThrow(/at least 10 characters/)
    expect(a.sync.status().cloud.target).toBeNull()
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })

    const b = device('b')
    await expect(b.sync.connect({ target: folder(), password: null })).rejects.toThrow(/not encrypted/)
    await b.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(b.sync.status().cloud).toMatchObject({ encrypted: false, state: 'idle' })
  })

  it('takes a new device id when a copy of its database syncs under the same one', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'before', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    await a.store.backup(join(dir, 'b.db'))
    const b = device('b')
    b.sync.start()
    const id = (d: Device): string => (d.service.settings()[SYNC_SETTING] as { device: string }).device
    expect(id(b)).toBe(id(a))

    // b writes the next number of the shared folder while a still knows the folder as it was
    b.service.addCard({ deckId: 1, front: 'from b', back: 'x', tags: '' })
    expect((await b.sync.now()).cloud.error).toBeNull()
    a.service.addCard({ deckId: 1, front: 'from a', back: 'x', tags: '' })
    expect((await a.sync.now()).cloud.error).toBeNull()
    await b.sync.now()
    expect(id(a)).not.toBe(id(b))
    expect(fronts(a)).toEqual(['before', 'from a', 'from b'])
    expect(fronts(b)).toEqual(['before', 'from a', 'from b'])
  })

  it('tells the window what a sync pulled before it had to take a new device id', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'before', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    await a.store.backup(join(dir, 'b.db'))
    const b = device('b')
    b.sync.start()
    b.service.addCard({ deckId: 1, front: 'from b', back: 'x', tags: '' })
    await b.sync.now()

    a.service.addCard({ deckId: 1, front: 'from a', back: 'x', tags: '' })
    const before = a.changes
    expect((await a.sync.now()).cloud.error).toBeNull()
    expect(fronts(a)).toEqual(['before', 'from a', 'from b'])
    expect(a.changes).toBeGreaterThan(before)
  })

  it('keeps the vault key in the keychain, not in the database, and syncs with it after a restart', async () => {
    const keychain = new MemorySecrets()
    const a = device('a', keychain)
    a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    await a.sync.stop()
    const stored = a.service.settings()[SYNC_SETTING] as { keychain: boolean; cloud: { vault: string | null; encrypted: boolean } }
    expect(stored).toMatchObject({ keychain: true, cloud: { vault: null, encrypted: true } })
    expect([...keychain.values.values()].join()).toContain('"vault":"')

    const again = device('a', keychain)
    expect(again.sync.status().cloud.encrypted).toBe(true)
    again.service.addCard({ deckId: 1, front: 'after the restart', back: 'x', tags: '' })
    expect((await again.sync.now()).cloud.error).toBeNull()
    const b = device('b')
    await b.sync.connect({ target: folder(), password: 'correct horse battery' })
    expect(fronts(b)).toEqual(['after the restart', 'secret'])
  })

  it('leaves the keychain and the keys on the target alone while it syncs', async () => {
    const keychain = new MemorySecrets()
    let writes = 0
    const counted: SecretStore = { get: (name) => keychain.get(name), set: (name, value) => (writes++, keychain.set(name, value)), delete: (name) => keychain.delete(name) }
    const a = device('a', counted)
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    const b = device('b')
    await b.sync.connect({ target: folder(), password: 'correct horse battery' })
    const afterConnect = writes
    let reads = 0
    const files = folderFiles(cloud)
    ;(b.sync as unknown as { files: () => typeof files }).files = () => ({ ...files, read: (path) => (path === 'keys.json' && reads++, files.read(path)) })
    for (const front of ['one', 'two', 'three']) {
      a.service.addCard({ deckId: 1, front, back: 'x', tags: '' })
      await a.sync.now()
      await b.sync.now()
    }
    await a.sync.stop()
    await b.sync.stop()
    expect(writes).toBe(afterConnect)
    expect(reads).toBe(0)
  })

  it('keeps no secret in the database without a keychain, and asks for the sync password after a start', async () => {
    const broken: SecretStore = { get: () => Promise.reject(new Error('no keychain')), set: () => Promise.reject(new Error('no keychain')), delete: () => Promise.resolve() }
    for (const secrets of [undefined, broken]) {
      rmSync(cloud, { recursive: true, force: true })
      mkdirSync(cloud)
      const name = secrets ? 'broken' : 'none'
      const a = device(name, secrets)
      a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
      const { recoveryKey } = await a.sync.connect({ target: folder(), password: 'correct horse battery' })
      await a.sync.stop()
      const stored = JSON.stringify(a.service.settings()[SYNC_SETTING])
      expect(stored).toContain('"vault":null')
      expect(stored).toContain('"local":{"keys"')
      expect(a.sync.status().cloud).toMatchObject({ asksAfterStart: true, locked: null })

      const again = device(name, secrets)
      again.sync.start()
      expect((await again.sync.now()).cloud.locked).toEqual({ syncPassword: true, webdavPassword: false })
      again.service.addCard({ deckId: 1, front: 'after the start', back: 'x', tags: '' })
      await expect(again.sync.unlock('cloud', { password: 'wrong password', webdavPassword: null })).rejects.toThrow(/Wrong sync password/)
      expect((await again.sync.unlock('cloud', { password: recoveryKey!, webdavPassword: null })).cloud).toMatchObject({ locked: null, error: null })
      expect(JSON.stringify(again.service.settings()[SYNC_SETTING])).toContain('"vault":null')
      const b = device(`${name}-b`)
      await b.sync.connect({ target: folder(), password: 'correct horse battery' })
      expect(fronts(b)).toEqual(['after the start', 'secret'])
    }
  })

  it('does not keep the keys of a target that was replaced while they were being read', async () => {
    const a = device('a')
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    type Controller = { readKeysFile(target: { kind: string; path?: string }, tokens: null): Promise<string | null>; sealLocally(fresh: boolean): Promise<void>; keychainWrites: Promise<void> }
    const controller = a.sync as unknown as Controller
    const read = controller.readKeysFile.bind(controller)
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    controller.readKeysFile = async (target, tokens) => {
      const keys = await read(target, tokens)
      if (target.path === cloud) await gate
      return keys
    }
    const sealing = controller.sealLocally(true)
    await a.sync.disconnect('cloud')
    const other = join(dir, 'other')
    mkdirSync(other)
    await a.sync.connect({ target: { kind: 'folder', path: other }, password: 'another sync password' })
    await controller.keychainWrites
    release()
    await sealing
    await controller.keychainWrites
    const kept = (a.service.settings()[SYNC_SETTING] as { cloud: { local: { keys: string } } }).cloud.local.keys
    expect(kept).toBe(readFileSync(join(other, 'keys.json'), 'utf8'))
  })

  it('unlocks after a start without a keychain while the target cannot be reached', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    await a.sync.stop()

    const again = device('a')
    await again.sync.stop()
    expect(JSON.stringify(again.service.settings()[SYNC_SETTING])).toContain('"local":{"keys"')
    const away = `${cloud}-away`
    renameSync(cloud, away)
    writeFileSync(cloud, 'not a folder any more')
    const later = device('a')
    later.service.addCard({ deckId: 1, front: 'offline', back: 'x', tags: '' })
    expect((await later.sync.unlock('cloud', { password: 'correct horse battery', webdavPassword: null })).cloud).toMatchObject({ locked: null, state: 'error' })
    rmSync(cloud)
    renameSync(away, cloud)
    expect((await later.sync.now()).cloud.error).toBeNull()
  })

  it('unlocks without a keychain with a sync password changed on another device', async () => {
    const a = device('a')
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    const b = device('b')
    await b.sync.connect({ target: folder(), password: 'correct horse battery' })
    await b.sync.stop()
    const keptBefore = JSON.stringify((b.service.settings()[SYNC_SETTING] as { cloud: { local: unknown } }).cloud.local)
    await a.sync.changePassword('cloud', 'a new and longer password')

    const again = device('b')
    expect((await again.sync.unlock('cloud', { password: 'a new and longer password', webdavPassword: null })).cloud).toMatchObject({ locked: null, error: null })
    await again.sync.stop()
    expect(JSON.stringify((again.service.settings()[SYNC_SETTING] as { cloud: { local: unknown } }).cloud.local)).not.toBe(keptBefore)
  })

  it('asks for nothing while the keychain has not answered yet', async () => {
    const keychain = new MemorySecrets()
    const a = device('a', keychain)
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    await a.sync.stop()

    let answer = (): void => {}
    const slow: SecretStore = { get: (name) => new Promise((resolve) => (answer = () => resolve(keychain.get(name)))), set: (name, value) => keychain.set(name, value), delete: (name) => keychain.delete(name) }
    const again = device('a', slow)
    expect(again.sync.status().cloud.locked).toBeNull()
    answer()
    expect((await again.sync.now()).cloud.locked).toBeNull()
  })

  it('moves secrets that older settings hold into a keychain that appears', async () => {
    const a = device('a')
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    await a.sync.stop()
    const { device: id } = a.service.settings()[SYNC_SETTING] as { device: string }
    const vault = (a.sync as unknown as { config: { cloud: { vault: string } } }).config.cloud.vault
    a.service.setSetting(SYNC_SETTING, { device: id, cloud: { target: folder(), vault, tokens: null, lastSync: 1 }, server: null })

    const keychain = new MemorySecrets()
    const withKeychain = device('a', keychain)
    await withKeychain.sync.stop()
    expect(withKeychain.service.settings()[SYNC_SETTING]).toMatchObject({ keychain: true, cloud: { vault: null, encrypted: true } })
    expect(keychain.values.get(`${id}/cloud`)).toContain(vault)
    expect(withKeychain.sync.status().cloud).toMatchObject({ asksAfterStart: false, locked: null })
  })

  it('takes over settings from when there was one target only, with the key in the keychain', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    await a.sync.stop()
    const { device: id, cloud } = a.service.settings()[SYNC_SETTING] as { device: string; cloud: { lastSync: number } }
    const vault = (a.sync as unknown as { config: { cloud: { vault: string } } }).config.cloud.vault
    const keychain = new MemorySecrets()
    await keychain.set(`${id}/cloud`, JSON.stringify({ vault, password: null, tokens: null }))
    a.service.setSetting(SYNC_SETTING, { device: id, target: folder(), vault: null, lastSync: cloud.lastSync, encrypted: true, keychain: true })

    const again = device('a', keychain)
    again.service.addCard({ deckId: 1, front: 'after the update', back: 'x', tags: '' })
    expect((await again.sync.now()).cloud).toMatchObject({ encrypted: true, error: null, locked: null })
    const b = device('b')
    await b.sync.connect({ target: folder(), password: 'correct horse battery' })
    expect(fronts(b)).toEqual(['after the update', 'secret'])

    // without the key the encrypted target is not opened as if it were not encrypted
    const lost = new MemorySecrets()
    again.service.setSetting(SYNC_SETTING, { device: id, target: folder(), vault: null, lastSync: cloud.lastSync, encrypted: true, keychain: true })
    await again.sync.stop()
    const without = device('a', lost)
    expect((await without.sync.now()).cloud.locked).toEqual({ syncPassword: true, webdavPassword: false })
  })

  it('keeps no WebDAV password without a keychain, not even with a sync password', () => {
    const a = device('a')
    const webdav = { kind: 'webdav' as const, url: 'https://cloud.example.org/dav', user: 'ada', password: 'webdav secret' }
    a.service.setSetting(SYNC_SETTING, { device: 'd1', cloud: { target: webdav, vault: null, tokens: null, lastSync: null }, server: null })
    const again = device('a')
    return again.sync.stop().then(() => {
      expect(JSON.stringify(again.service.settings()[SYNC_SETTING])).not.toContain('webdav secret')
      expect(device('a').sync.status().cloud).toMatchObject({ locked: { syncPassword: false, webdavPassword: true }, asksAfterStart: true })
      again.service.setSetting(SYNC_SETTING, { device: 'd1', cloud: { target: { ...webdav, password: '' }, vault: null, tokens: null, encrypted: true, lastSync: null, local: { keys: '{}', secrets: '' } }, server: null })
      expect(device('a').sync.status().cloud).toMatchObject({ locked: { syncPassword: true, webdavPassword: true } })
    })
  })

  it('keeps the data when disconnected, and merges without duplicates when connected again', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'one', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect((await a.sync.disconnect('cloud')).cloud).toMatchObject({ target: null, state: 'off' })
    expect(fronts(a)).toEqual(['one'])
    a.service.addCard({ deckId: 1, front: 'two', back: 'x', tags: '' })
    expect(a.sync.status().cloud.pending).toBe(false)
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(fronts(a)).toEqual(['one', 'two'])
    const b = device('b')
    await b.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(fronts(b)).toEqual(['one', 'two'])
  })

  it('counts a change from when it was made, not from when it is synced', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'q', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    const b = device('b')
    await b.sync.connect({ target: folder(), password: null, unencrypted: true })
    const card = (d: Device) => d.service.searchCards('q', null, 1)[0]

    // a answers and does not sync yet; the app notes changes every few seconds
    a.service.answer(card(a).id, 1)
    a.sync.note()
    await new Promise((resolve) => setTimeout(resolve, 20))
    b.service.answer(card(b).id, 4)
    await b.sync.now()
    const newer = card(b)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await a.sync.now()
    await b.sync.now()
    expect(card(a)).toMatchObject({ kind: newer.kind, due: newer.due })
    expect(card(b)).toMatchObject({ kind: newer.kind, due: newer.due })
  })

  it('shows an error and stays connected when the target cannot be used', async () => {
    const a = device('a')
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    rmSync(cloud, { recursive: true })
    writeFileSync(cloud, 'not a folder any more')
    a.service.addCard({ deckId: 1, front: 'offline', back: 'x', tags: '' })
    const status = (await a.sync.now()).cloud
    expect(status.state).toBe('error')
    expect(status.error).toBeTruthy()
    expect(status.pending).toBe(true)
    expect(fronts(a)).toEqual(['offline'])
  })

  it('takes over the settings from when there was one target only', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'one', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    await a.sync.stop()
    const { device: id, cloud: place } = a.service.settings()[SYNC_SETTING] as { device: string; cloud: { lastSync: number } }
    a.service.setSetting(SYNC_SETTING, { device: id, target: folder(), vault: null, tokens: null, lastSync: place.lastSync })

    const again = new SyncController({ store: a.store, service: a.service, media: a.media, backupDir: join(dir, 'a-backups'), emit: () => {}, changed: () => {} })
    open.push({ store: new Store(join(dir, 'unused.db')), sync: again })
    expect(again.status().cloud).toMatchObject({ target: folder(), state: 'idle', lastSync: place.lastSync, pending: false })
    expect(again.status().server.target).toBeNull()
    expect(a.service.settings()[SYNC_SETTING]).toEqual({ device: id, cloud: { target: folder(), vault: null, tokens: null, lastSync: place.lastSync, encrypted: false }, server: null, hints: {}, keychain: false, othersDocs: [] })
    a.service.addCard({ deckId: 1, front: 'two', back: 'x', tags: '' })
    await again.now()
    const b = device('b')
    await b.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(fronts(b)).toEqual(['one', 'two'])
  })

  it('takes over the keys kept without a keychain from when there was one target only, and unlocks with them offline', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'secret', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: 'correct horse battery' })
    await a.sync.stop()
    const { device: id, cloud: place } = a.service.settings()[SYNC_SETTING] as { device: string; cloud: { lastSync: number; local: { keys: string } } }
    a.service.setSetting(SYNC_SETTING, { device: id, target: folder(), vault: null, lastSync: place.lastSync, encrypted: true, local: { keys: place.local.keys } })
    const away = `${cloud}-away`
    renameSync(cloud, away)
    writeFileSync(cloud, 'not a folder any more')

    const again = device('a')
    expect(again.sync.status().cloud.locked).toEqual({ syncPassword: true, webdavPassword: false })
    expect((await again.sync.unlock('cloud', { password: 'correct horse battery', webdavPassword: null })).cloud).toMatchObject({ locked: null })
    rmSync(cloud)
    renameSync(away, cloud)
    expect((await again.sync.now()).cloud.error).toBeNull()
  })

  it('restores a version without variants as one without variants', async () => {
    const a = device('a')
    const card = a.service.addCard({ deckId: 1, front: 'q', back: 'a', tags: '' })
    await a.sync.connect({ target: folder(), password: null, unencrypted: true })
    a.service.updateCard(card.id, { deckId: 1, front: 'q', back: 'a', tags: '', variants: [{ type: 'typed', question: '', answer: 'a' }] })
    a.sync.note()
    const versions = a.sync.cardVersions(card.id)
    expect(versions.map((v) => v.variants === null)).toEqual([true, false])
    a.sync.restoreCardVersion(card.id, versions[0])
    expect(a.service.getCard(card.id).variants ?? []).toEqual([])
  })

  it('stays connected and says so when the server does not sign out the other devices', async () => {
    const store = new Store(join(dir, 'everywhere.db'))
    const service = new Service(store)
    service.setSetting(SYNC_SETTING, { device: 'd', cloud: null, server: { target: { kind: 'server', url: 'https://sync.example.org', user: 'ada' }, vault: null, tokens: { access: 'a', refresh: 'r' }, lastSync: null }, hints: {} })
    const failing = (() => Promise.resolve(new Response(JSON.stringify({ error: 'down' }), { status: 503 }))) as unknown as typeof fetch
    const sync = new SyncController({ store, service, media: new MediaStore(join(dir, 'everywhere-media')), backupDir: join(dir, 'everywhere-backups'), emit: () => {}, changed: () => {}, fetch: failing })
    open.push({ store, sync })
    await expect(sync.signOutEverywhere()).rejects.toThrow(/did not sign out the other devices/)
    expect(sync.status().server.target).toMatchObject({ kind: 'server', user: 'ada' })
  })

  it('shows an error instead of failing when the saved WebDAV address is not valid', async () => {
    const a = device('a')
    const webdav = { kind: 'webdav' as const, url: '', user: 'ada', password: 'webdav secret' }
    a.service.setSetting(SYNC_SETTING, { device: 'd1', target: webdav, vault: null, lastSync: null })
    const again = device('a', new MemorySecrets())
    const { cloud: status } = await again.sync.now()
    expect(status.state).toBe('error')
    expect(status.error).toMatch(/address of the WebDAV folder/)
  })

  it('does not report a sync while the target is locked', async () => {
    const a = device('a')
    const webdav = { kind: 'webdav' as const, url: 'https://cloud.example.org/dav', user: 'ada', password: 'webdav secret' }
    a.service.setSetting(SYNC_SETTING, { device: 'd1', target: webdav, vault: null, lastSync: null })
    await device('a').sync.stop()
    const locked = device('a')
    await locked.sync.now()
    expect(locked.statuses.map((s) => s.cloud.state)).not.toContain('syncing')
  })

  it('keeps a deck that another member deleted as a deck file in the Trash', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'theirs', back: 'x', tags: '' })
    const trashed: string[] = []
    const keep = deckKeeper({ store: a.store, media: a.media, backupDir: join(dir, 'kept'), trash: (file) => Promise.resolve(renameSync(file, join(dir, basename(file)))).then(() => trashed.push(basename(file))) })
    const trash = keep(1)
    a.service.deleteCards([a.service.searchCards('theirs', 1, 1)[0].id])
    await trash()
    expect(trashed).toEqual(['Default.bsdeck'])
    expect(readDeckFile(readFileSync(join(dir, 'Default.bsdeck'))).file.cards.map((card) => card.front)).toEqual(['theirs'])
    expect(readdirSync(join(dir, 'kept', 'deleted-decks'))).toEqual([])
    const failing = deckKeeper({ store: a.store, media: a.media, backupDir: join(dir, 'kept'), trash: () => Promise.reject(new Error('no Trash')) })(1)
    await expect(failing()).rejects.toThrow(/a copy is in .*Default\.bsdeck \(no Trash\)/)
  })

  it('sends what a shared space left behind to an unencrypted folder only when the user agrees', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'mine', back: 'x', tags: '' })
    const { uid } = a.store.connection().prepare('SELECT uid FROM decks WHERE id = 1').get() as { uid: string }
    a.store.connection().prepare(`INSERT INTO sync_mounts (doc_id, uid) VALUES ('s-11111111', 'folder')`).run()
    a.store.connection().prepare(`INSERT INTO sync_owners (kind, uid, doc_id) VALUES ('decks', ?, 's-11111111')`).run(uid)
    const copy = join(dir, 'b.db')
    await a.store.backup(copy)
    scrubBackup(copy)
    const b = device('b')
    const { status } = await b.sync.connect({ target: folder(), password: null, unencrypted: true })
    expect(status.library.heldBack).toEqual(['Shared space'])
    const sent = (): string[] => readdirSync(join(folder().path, 'docs'))
    expect(existsSync(join(folder().path, 'docs')) ? sent() : []).toEqual([])
    expect((await b.sync.sendHeldBack()).library.heldBack).toBeUndefined()
    expect(sent().sort()).toEqual([`d-${uid}`, 'user'])
  })

  it('keeps a copy of the database before the first sync, and no secrets in copies', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'mine', back: 'x', tags: '' })
    await a.sync.connect({ target: folder(), password: 'a long sync password' })
    expect(a.service.settings()[SYNC_SETTING]).toMatchObject({ cloud: { target: folder() }, server: null })
    a.service.setSetting('appleCalendar', { connected: true, calendarId: 'private' })
    a.service.setSetting('mcp', { enabled: true, port: 3917, token: 'secret' })

    const [copy] = readdirSync(join(dir, 'a-backups'))
    expect(copy).toMatch(/^before-sync-.*\.db$/)
    const backup = join(dir, 'backup.db')
    await a.store.backup(backup)
    scrubBackup(backup)
    for (const file of [backup, join(dir, 'a-backups', copy)]) {
      const db = new Database(file, { readonly: true })
      expect(db.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key IN ('sync', 'mcp', 'appleCalendar')`).get()).toEqual({ n: 0 })
      expect(
        db.prepare(`SELECT (SELECT COUNT(*) FROM sync_docs) + (SELECT COUNT(*) FROM sync_log) + (SELECT COUNT(*) FROM sync_cursors) + (SELECT COUNT(*) FROM sync_sent) AS n`).get()
      ).toEqual({ n: 0 })
      expect(db.prepare(`SELECT tracking FROM sync_state`).get()).toEqual({ tracking: 0 })
      expect(db.prepare(`SELECT front FROM cards`).all()).toEqual([{ front: 'mine' }])
      db.close()
    }
  })
})

describe('sync through a plug-in target', () => {
  const target = { kind: 'plugin' as const, pluginId: 'store', targetId: 'mem' }

  /** A storage in memory that answers like a plug-in's script; `live` is the plug-in's switch. */
  function memoryHost() {
    const files = new Map<string, string>()
    const state = { live: true, installed: true }
    const host: PluginSyncHost = {
      describe: (pluginId, targetId) => (state.installed && pluginId === 'store' && targetId === 'mem' ? { pluginName: 'Memory store', label: 'Memory', live: state.live } : null),
      call: (_plugin, _target, op: SyncTargetOp, args) => {
        if (!state.live) return Promise.reject(new Error('plug-in is off'))
        const path = args.path as string
        if (op === 'list') return Promise.resolve([...files].filter(([p]) => p.startsWith(args.prefix as string)).map(([p, data]) => ({ path: p, size: data.length, modified: 0 })))
        if (op === 'read') return Promise.resolve({ base64: files.get(path) ?? null })
        if (op === 'write') files.set(path, args.base64 as string)
        if (op === 'delete') files.delete(path)
        return Promise.resolve({})
      }
    }
    return { host, files, state }
  }

  it('syncs two devices through it, encrypted, and shows the target in the status', async () => {
    const { host, files } = memoryHost()
    const a = device('a', undefined, host)
    a.service.addCard({ deckId: 1, front: 'from a', back: 'x', tags: '' })
    expect(await a.sync.inspect(target)).toEqual({ target, exists: false, encrypted: false })
    const connected = await a.sync.connect({ target, password: 'a long enough password' })
    expect(connected.status.cloud).toMatchObject({ target: { ...target, label: 'Memory', pluginName: 'Memory store', problem: null }, state: 'idle', error: null, encrypted: true })
    expect([...files.keys()]).toContain('format.json')
    expect([...files.keys()].some((p) => p.startsWith('docs/'))).toBe(true)

    const b = device('b', undefined, host)
    expect(await b.sync.inspect(target)).toMatchObject({ exists: true, encrypted: true })
    await b.sync.connect({ target, password: 'a long enough password' })
    expect(fronts(b)).toEqual(['from a'])
    b.service.addCard({ deckId: b.service.decks()[0].id, front: 'from b', back: 'y', tags: '' })
    await b.sync.now()
    await a.sync.now()
    expect(fronts(a)).toEqual(['from a', 'from b'])
  })

  it('does not sync while its plug-in is off, keeps the data, and goes on when it is on again', async () => {
    const { host, files, state } = memoryHost()
    const a = device('a', undefined, host)
    await a.sync.connect({ target, password: null, unencrypted: true })
    state.live = false
    a.service.addCard({ deckId: 1, front: 'while off', back: 'x', tags: '' })
    const before = files.size
    const { cloud: off } = await a.sync.now()
    expect(off).toMatchObject({ state: 'error', pending: true, target: { kind: 'plugin', problem: expect.stringContaining('Memory store') as string } })
    expect(off.error).toContain('is not running')
    expect(files.size).toBe(before)
    expect(fronts(a)).toEqual(['while off'])

    state.live = true
    const { cloud: on } = await a.sync.now()
    expect(on).toMatchObject({ state: 'idle', error: null, pending: false })
    expect(on.target).toMatchObject({ problem: null })
    const b = device('b', undefined, host)
    await b.sync.connect({ target, password: null, unencrypted: true })
    expect(fronts(b)).toEqual(['while off'])
  })

  it('says so when the plug-in is gone, and keeps the data and the choice', async () => {
    const { host, state } = memoryHost()
    const a = device('a', undefined, host)
    await a.sync.connect({ target, password: null, unencrypted: true })
    state.installed = false
    a.service.addCard({ deckId: 1, front: 'kept', back: 'x', tags: '' })
    const { cloud: status } = await a.sync.now()
    expect(status.error).toContain('not installed')
    expect(status.target).toMatchObject({ kind: 'plugin', pluginId: 'store', label: 'mem', pluginName: 'store' })
    expect(fronts(a)).toEqual(['kept'])
  })

  it('shows an error of the plug-in like other storage errors', async () => {
    const { host, state } = memoryHost()
    const a = device('a', undefined, host)
    await a.sync.connect({ target, password: null, unencrypted: true })
    host.call = () => Promise.reject(new Error('quota exceeded'))
    a.service.addCard({ deckId: 1, front: 'x', back: 'x', tags: '' })
    const { cloud: status } = await a.sync.now()
    expect(state.live).toBe(true)
    expect(status.state).toBe('error')
    expect(status.error).toContain('quota exceeded')
  })
})
