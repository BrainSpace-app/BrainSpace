import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../../src/main/db'
import { MediaStore } from '../../src/main/media'
import { MemorySecrets } from '../../src/main/secrets'
import { Service } from '../../src/main/service'
import type { Handlers } from '../../src/main/serviceHandlers'
import { SyncController } from '../../src/main/sync'
import type { SyncTarget } from '../../src/shared/sync'
import type { SyncCore } from '../../src/sync/controller'
import { FileExists, type Files } from '../../src/sync/files'
import { folderFiles } from '../../src/sync/folder'
import { dispatch, EXISTS, type FilesOp, type WindowHost } from './dispatch'
import type { MediaHost } from './fileHandlers'
import { insideRoot } from './folderPath'
import { createSync, syncChannels } from './sync'

// The mobile app's sync against a desktop's, through one folder: the window's side is played by folderFiles on a
// folder here (the native plug-in's part), behind `dispatch`, so errors reach the worker as messages, as they do.

let dir: string
let stop: (() => Promise<void>)[]

/** The window: a picked folder is a folder under `dir`, named by its root. */
function windowSide(media: Map<string, Uint8Array>, secrets: MemorySecrets): Handlers {
  const files = (target: SyncTarget): Files => {
    if (target.kind !== 'folder') throw new Error('folders only here')
    const { root, path } = insideRoot(target.path, '')
    const inner = folderFiles(join(dir, root, path))
    return {
      ...inner,
      write: async (file, data, options) => {
        try {
          await inner.write(file, data, options)
        } catch (e) {
          if (e instanceof FileExists) throw new Error(`${EXISTS}${file}`, { cause: e })
          throw e
        }
      }
    }
  }
  return {
    'sync:files': (target: SyncTarget, op: FilesOp, args: unknown[]) => (files(target)[op] as (...a: unknown[]) => Promise<unknown>)(...args),
    'sync:folderExists': () => true,
    'sync:folderNames': async (path: string) => folderFiles(join(dir, insideRoot(path, '').root, insideRoot(path, '').path)).list(''),
    'sync:makeFolder': () => undefined,
    'secrets:get': (name: string) => secrets.get(name),
    'secrets:set': (name: string, value: string) => secrets.set(name, value),
    'secrets:delete': (name: string) => secrets.delete(name),
    'media:list': () => new Map([...media].map(([name, data]) => [name, data.length])),
    'media:read': (names: string[]) => new Map(names.filter((n) => media.has(n)).map((n) => [n, media.get(n)!])),
    'media:write': (files: Map<string, Uint8Array>) => {
      for (const [name, data] of files) media.set(name, data)
    }
  }
}

function phone() {
  const store = new Store(join(dir, 'phone.db'))
  const service = new Service(store)
  const media = new Map<string, Uint8Array>()
  const secrets = new MemorySecrets()
  const window = windowSide(media, secrets)
  let id = 0
  const host = {
    call: async (channel: string, args: unknown[]) => {
      const response = await dispatch(window, { id: ++id, channel, args })
      if (!response.ok) throw new Error(response.error)
      return response.value
    },
    emit: () => {}
  } as unknown as WindowHost
  const mediaHost: MediaHost = {
    list: () => host.call('media:list', []) as Promise<Map<string, number>>,
    read: (names) => host.call('media:read', [names]) as Promise<Map<string, Uint8Array>>,
    write: async (files) => void (await host.call('media:write', [files]))
  }
  const sync: SyncCore = createSync({ store, service, host, media: mediaHost })
  stop.push(async () => {
    await sync.stop()
    store.close()
  })
  return { store, service, media, secrets, sync, channels: syncChannels(sync, service) }
}

function desktop() {
  const store = new Store(join(dir, 'desktop.db'))
  const service = new Service(store)
  const media = new MediaStore(join(dir, 'desktop-media'))
  const sync = new SyncController({ store, service, media, backupDir: join(dir, 'backups'), emit: () => {}, changed: () => {} })
  stop.push(async () => {
    await sync.stop()
    store.close()
  })
  return { service, media, sync }
}

const fronts = (service: Service): string[] => service.searchCards('', null, 100).map((c) => c.front).sort()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mobile-sync-'))
  stop = []
})
afterEach(async () => {
  for (const s of stop) await s()
  rmSync(dir, { recursive: true, force: true })
})

describe('sync in the mobile app', () => {
  it('syncs cards and images with a desktop through a folder, both ways', async () => {
    const pc = desktop()
    pc.media.save('pic.png', new Uint8Array([1, 2, 3]))
    pc.service.addCard({ deckId: 1, front: '<img src="pic.png">', back: 'x', tags: '' })
    await pc.sync.connect({ target: { kind: 'folder', path: join(dir, 'Sync', 'BrainSpace') }, password: 'a long sync password' })

    const p = phone()
    const found = await p.sync.inspect({ kind: 'folder', path: 'Sync', label: 'Sync' })
    expect(found).toEqual({ target: { kind: 'folder', path: 'Sync#BrainSpace', label: 'Sync/BrainSpace' }, exists: true, encrypted: true })
    await p.sync.connect({ target: found.target, password: 'a long sync password' })
    expect(fronts(p.service)).toEqual(['<img src="pic.png">'])
    expect(p.media.get('pic.png')).toEqual(new Uint8Array([1, 2, 3]))

    // an image the window saved after the sync started
    p.media.set('phone.png', new Uint8Array([4, 5]))
    p.service.addCard({ deckId: p.service.decks()[0].id, front: '<img src="phone.png">', back: 'y', tags: '' })
    expect((await p.sync.now()).cloud.error).toBeNull()
    await pc.sync.now()
    expect(fronts(pc.service)).toEqual(['<img src="phone.png">', '<img src="pic.png">'])
    expect(new Uint8Array(pc.media.read('phone.png')!)).toEqual(new Uint8Array([4, 5]))
  })

  it('keeps the vault key in the secrets, not in the database', async () => {
    const p = phone()
    await p.sync.connect({ target: { kind: 'folder', path: 'Sync', label: 'Sync' }, password: 'a long sync password' })
    expect(await p.secrets.get(`${(p.service.settings().sync as { device: string }).device}/cloud`)).toContain('"vault":"')
    expect(JSON.stringify(p.service.settings().sync)).not.toContain('"vault":"')
  })

  it('keeps the sync setting from the window', async () => {
    const p = phone()
    await p.sync.connect({ target: { kind: 'folder', path: 'Sync' }, password: null, unencrypted: true })
    expect(await (p.channels['settings:get'] as () => Promise<Record<string, unknown>>)()).not.toHaveProperty('sync')
    expect(() => (p.channels['settings:set'] as (k: string, v: unknown) => void)('sync', {})).toThrow('cannot be changed')
  })
})
