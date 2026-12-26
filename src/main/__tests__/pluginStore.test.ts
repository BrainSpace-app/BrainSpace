import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginSettings } from '../pluginStore'
import { KEYCHAIN_TIMEOUT_MS, MemorySecrets, within, type SecretStore } from '../secrets'

const fsHooks = vi.hoisted(() => ({ failChmod: false, calls: [] as string[] }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    chmodSync: (...args: Parameters<typeof actual.chmodSync>) => {
      if (fsHooks.failChmod) throw new Error('EPERM')
      return actual.chmodSync(...args)
    },
    fsyncSync: (...args: Parameters<typeof actual.fsyncSync>) => {
      fsHooks.calls.push('fsync')
      return actual.fsyncSync(...args)
    },
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      fsHooks.calls.push('rename')
      return actual.renameSync(...args)
    }
  }
})

let root: string
let settings: PluginSettings

const modeOf = (path: string): number => statSync(path).mode & 0o777
const folder = (): string => join(root, 'dialog')
const file = (): string => join(folder(), 'settings.json')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainspace-plugin-settings-'))
  settings = new PluginSettings(root)
  fsHooks.failChmod = false
  fsHooks.calls = []
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const legacy = (data: Record<string, unknown>): void => {
  mkdirSync(folder(), { recursive: true })
  writeFileSync(file(), JSON.stringify(data), { mode: 0o600 })
}

describe('PluginSettings', () => {
  it('keeps other keys, removes a key with null and hides "_" keys from the window', async () => {
    await settings.setWithSecrets('dialog', 'language', 'de')
    await settings.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    await settings.setWithSecrets('dialog', 'speed', 2)
    await settings.setWithSecrets('dialog', 'speed', null)
    expect(await settings.allWithSecrets('dialog')).toEqual({ language: 'de', _openaiKey: 'sk-secret' })
    expect(settings.visible('dialog')).toEqual({ language: 'de' })
  })

  it('refuses invalid keys', () => {
    for (const key of ['', '1a', '__x', 'a b', 'a'.repeat(65)]) {
      expect(() => settings.setWithSecrets('dialog', key, 1)).toThrow('invalid setting')
    }
    expect(existsSync(settings.dir('dialog'))).toBe(false)
  })

  it('leaves no temporary file behind', async () => {
    await settings.setWithSecrets('dialog', 'a', 1)
    await settings.setWithSecrets('dialog', 'a', 2)
    expect(readdirSync(folder())).toEqual(['settings.json'])
  })

  it('flushes the temporary file before it renames it over the settings', async () => {
    await settings.setWithSecrets('dialog', 'a', 1)
    expect(fsHooks.calls).toEqual(['fsync', 'rename'])
  })

  describe.skipIf(process.platform === 'win32')('file modes', () => {
    let umask: number

    beforeEach(() => {
      umask = process.umask(0)
    })

    afterEach(() => {
      process.umask(umask)
    })

    it('writes the folder as 0700 and the file as 0600 whatever the umask', async () => {
      await settings.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
      expect(modeOf(folder())).toBe(0o700)
      expect(modeOf(file())).toBe(0o600)
    })

    it('does not leave a leftover temporary file readable by others', async () => {
      mkdirSync(folder(), { mode: 0o755 })
      writeFileSync(`${file()}.tmp`, 'old', { mode: 0o644 })
      await settings.setWithSecrets('dialog', 'a', 1)
      expect(existsSync(`${file()}.tmp`)).toBe(false)
      expect(modeOf(file())).toBe(0o600)
    })

    it.each(['all', 'set'] as const)('tightens an existing 0644 file in a 0755 folder on %s', async (call) => {
      mkdirSync(folder(), { mode: 0o755 })
      writeFileSync(file(), JSON.stringify({ _openaiKey: 'sk-secret' }), { mode: 0o644 })
      chmodSync(folder(), 0o755)
      chmodSync(file(), 0o644)

      if (call === 'all') expect(await settings.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
      else await settings.setWithSecrets('dialog', 'a', 1)

      expect(modeOf(folder())).toBe(0o700)
      expect(modeOf(file())).toBe(0o600)
      expect(JSON.parse(readFileSync(file(), 'utf8'))).toMatchObject({ _openaiKey: 'sk-secret' })
    })

    it('still reads the settings when chmod fails', async () => {
      mkdirSync(folder(), { mode: 0o755 })
      writeFileSync(file(), JSON.stringify({ a: 1 }), { mode: 0o644 })
      fsHooks.failChmod = true
      expect(await settings.allWithSecrets('dialog')).toEqual({ a: 1 })
      expect(modeOf(file())).toBe(0o644)
    })
  })
})


describe('PluginSettings with a keychain', () => {
  let keychain: MemorySecrets
  let withKeychain: PluginSettings

  const onDisk = (): Record<string, unknown> => JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>
  const failing = (): SecretStore => ({
    get: () => Promise.reject(new Error('locked')),
    set: () => Promise.reject(new Error('locked')),
    delete: () => Promise.reject(new Error('locked'))
  })
  const deferred = (): { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } => {
    let resolve!: () => void
    let reject!: (e: Error) => void
    const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)))
    return { promise, resolve, reject }
  }
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

  beforeEach(() => {
    keychain = new MemorySecrets()
    withKeychain = new PluginSettings(root, keychain)
  })

  it('keeps a "_" key in the keychain and only lists it in the file', async () => {
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    expect(keychain.values.get('dialog/_openaiKey')).toBe('"sk-secret"')
    expect(readFileSync(file(), 'utf8')).not.toContain('sk-secret')
    expect(onDisk()).toEqual({ $keychain: ['_openaiKey'] })
  })

  it('merges the keychain values into allWithSecrets, never shows the index and hides secrets from visible', async () => {
    await withKeychain.setWithSecrets('dialog', 'language', 'de')
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ language: 'de', _openaiKey: 'sk-secret' })
    expect(withKeychain.visible('dialog')).toEqual({ language: 'de' })
  })

  it('keeps the index when another key is set, and does not ask the keychain for it', async () => {
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    const set = vi.spyOn(keychain, 'set')
    await withKeychain.setWithSecrets('dialog', 'language', 'de')
    expect(onDisk()).toEqual({ $keychain: ['_openaiKey'], language: 'de' })
    expect(set).not.toHaveBeenCalled()
  })

  it('removes the entry and the index with null', async () => {
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    await withKeychain.setWithSecrets('dialog', '_openaiKey', null)
    expect(keychain.values.size).toBe(0)
    expect(onDisk()).toEqual({})
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({})
  })

  describe('a secret an older version left in the file', () => {
    it('moves to the keychain when the plug-in reads its settings, after being read back', async () => {
      legacy({ language: 'de', _openaiKey: 'sk-secret' })
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ language: 'de', _openaiKey: 'sk-secret' })
      expect(keychain.values.get('dialog/_openaiKey')).toBe('"sk-secret"')
      expect(onDisk()).toEqual({ language: 'de', $keychain: ['_openaiKey'] })
    })

    it('does not move on a write of a key that is not a secret', async () => {
      legacy({ _openaiKey: 'sk-secret' })
      await withKeychain.setWithSecrets('dialog', 'language', 'de')
      expect(onDisk()).toEqual({ _openaiKey: 'sk-secret', language: 'de' })
      expect(keychain.values.size).toBe(0)
    })

    it('stays in the file, and is still given out, when the keychain does not keep it', async () => {
      legacy({ _openaiKey: 'sk-secret' })
      keychain.get = () => Promise.resolve('"something else"')
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
      expect(onDisk()).toMatchObject({ _openaiKey: 'sk-secret' })
    })

    it('stays in the file, and is moved by a later read, when the keychain fails', async () => {
      legacy({ _openaiKey: 'sk-secret', _other: 'x' })
      const broken = new PluginSettings(root, failing())
      expect(await broken.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', _other: 'x' })
      expect(onDisk()).toMatchObject({ _openaiKey: 'sk-secret', _other: 'x' })

      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', _other: 'x' })
      expect(onDisk()).toEqual({ $keychain: ['_openaiKey', '_other'] })
      expect(keychain.values.size).toBe(2)
    })

    it('stays in the file without a keychain, and moves once there is one', async () => {
      legacy({ _openaiKey: 'sk-secret' })
      expect(await settings.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
      expect(onDisk()).toEqual({ _openaiKey: 'sk-secret' })
      await withKeychain.allWithSecrets('dialog')
      expect(onDisk()).toEqual({ $keychain: ['_openaiKey'] })
    })

    it('wins over an older keychain value', async () => {
      keychain.values.set('dialog/_openaiKey', '"old"')
      legacy({ $keychain: ['_openaiKey'], _openaiKey: 'newer' })
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'newer' })
      expect(keychain.values.get('dialog/_openaiKey')).toBe('"newer"')
    })

    it('is cleared without asking the keychain to keep it first', async () => {
      legacy({ _openaiKey: 'sk-secret' })
      const set = vi.spyOn(keychain, 'set')
      await withKeychain.setWithSecrets('dialog', '_openaiKey', null)
      expect(set).not.toHaveBeenCalled()
      expect(onDisk()).toEqual({})
      expect(keychain.values.size).toBe(0)
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({})
    })
  })

  describe('when the keychain cannot keep a secret', () => {
    it('says so and writes nothing, not even to the file', async () => {
      const broken = new PluginSettings(root, failing())
      await expect(broken.setWithSecrets('dialog', '_openaiKey', 'sk-secret')).rejects.toThrow(/keychain could not keep _openaiKey.*locked.*Nothing was saved/)
      expect(readFileSync(file(), 'utf8')).not.toContain('sk-secret')
    })

    it('leaves an older value in the file as it was', async () => {
      legacy({ _openaiKey: 'old' })
      const broken = new PluginSettings(root, failing())
      await expect(broken.setWithSecrets('dialog', '_openaiKey', 'new')).rejects.toThrow('locked')
      expect(onDisk()).toMatchObject({ _openaiKey: 'old' })
    })

    it('says so when it did not keep what it was given', async () => {
      keychain.get = () => Promise.resolve(null)
      await expect(withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')).rejects.toThrow('did not keep')
    })

    it('lists the key first, so a value it kept but could not confirm is deleted with the data', async () => {
      keychain.get = () => Promise.reject(new Error('locked'))
      await expect(withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')).rejects.toThrow('locked')
      expect(keychain.values.get('dialog/_openaiKey')).toBe('"sk-secret"')
      expect(onDisk()).toEqual({ $keychain: ['_openaiKey'] })
      await withKeychain.remove('dialog')
      expect(keychain.values.size).toBe(0)
    })

    it('gives up on a keychain that does not answer, after a minute, and the plug-in can go on', async () => {
      vi.useFakeTimers()
      try {
        const silent: SecretStore = {
          get: () => within(new Promise(() => {}), KEYCHAIN_TIMEOUT_MS),
          set: () => within(new Promise(() => {}), KEYCHAIN_TIMEOUT_MS),
          delete: () => within(new Promise(() => {}), KEYCHAIN_TIMEOUT_MS)
        }
        const hung = new PluginSettings(root, silent)
        const result = hung.setWithSecrets('dialog', '_openaiKey', 'sk-secret').catch((e: Error) => e.message)
        const next = hung.setWithSecrets('dialog', 'language', 'de')
        await vi.advanceTimersByTimeAsync(KEYCHAIN_TIMEOUT_MS)
        expect(await result).toMatch(/did not answer/)
        await next
        expect(onDisk()).toEqual({ $keychain: ['_openaiKey'], language: 'de' })
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('reading', () => {
    it('leaves out an indexed key whose entry is missing or cannot be read', async () => {
      legacy({ $keychain: ['_gone', '_locked', '_there'], language: 'de' })
      keychain.values.set('dialog/_there', '"x"')
      keychain.values.set('dialog/_locked', '"y"')
      const get = keychain.get.bind(keychain)
      keychain.get = (name) => (name.endsWith('_locked') ? Promise.reject(new Error('locked')) : get(name))
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ language: 'de', _there: 'x' })
    })

    it('ignores a "_" key that is neither in the file nor in the index', async () => {
      keychain.values.set('dialog/_stray', '"x"')
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({})
    })

    it('keeps giving out a secret it has read when the keychain fails later', async () => {
      await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
      keychain.get = () => Promise.reject(new Error('locked'))
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
    })

    it('does not ask the keychain again for a secret it has', async () => {
      await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
      const get = vi.spyOn(keychain, 'get')
      await withKeychain.allWithSecrets('dialog')
      await withKeychain.allWithSecrets('dialog')
      expect(get).not.toHaveBeenCalled()
    })

    it("does not let one plug-in's failing keychain call hide another plug-in's secrets", async () => {
      await withKeychain.setWithSecrets('a', '_k', 'ka')
      await withKeychain.setWithSecrets('b', '_k', 'kb')
      const fresh = new PluginSettings(root, keychain)
      const get = keychain.get.bind(keychain)
      keychain.get = (name) => (name.startsWith('a/') ? Promise.reject(new Error('locked')) : get(name))
      expect(await fresh.allWithSecrets('a')).toEqual({})
      expect(await fresh.allWithSecrets('b')).toEqual({ _k: 'kb' })
    })
  })

  describe('clearing a secret', () => {
    it('fails, and keeps the entry and its name, when the keychain cannot delete it; a retry deletes it', async () => {
      await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
      const del = keychain.delete.bind(keychain)
      keychain.delete = () => Promise.reject(new Error('locked'))
      await expect(withKeychain.setWithSecrets('dialog', '_openaiKey', null)).rejects.toThrow(/could not delete _openaiKey.*locked/)
      expect(onDisk()).toEqual({ $keychain: ['_openaiKey'] })
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })

      keychain.delete = del
      await withKeychain.setWithSecrets('dialog', '_openaiKey', null)
      expect(keychain.values.size).toBe(0)
      expect(onDisk()).toEqual({})
    })

    it('drops the name when there is no keychain to delete from', async () => {
      legacy({ $keychain: ['_openaiKey'], language: 'de' })
      await settings.setWithSecrets('dialog', '_openaiKey', null)
      expect(onDisk()).toEqual({ language: 'de' })
    })
  })

  describe('removing the data of a plug-in', () => {
    it("deletes all its secrets, even when one fails, and only that plug-in's", async () => {
      for (const key of ['_a', '_b', '_c']) await withKeychain.setWithSecrets('dialog', key, key)
      await withKeychain.setWithSecrets('other', '_a', 'keep')
      const del = keychain.delete.bind(keychain)
      keychain.delete = (name) => (name === 'dialog/_a' ? Promise.reject(new Error('locked')) : del(name))
      await withKeychain.remove('dialog')
      expect([...keychain.values.keys()].sort()).toEqual(['dialog/_a', 'other/_a'])
      expect(existsSync(folder())).toBe(false)
      expect(existsSync(withKeychain.dir('other'))).toBe(true)
    })

    it("is not held back by a failure of another plug-in's removal", async () => {
      await withKeychain.setWithSecrets('dialog', '_a', 'x')
      await withKeychain.setWithSecrets('other', '_a', 'y')
      const del = keychain.delete.bind(keychain)
      keychain.delete = (name) => (name.startsWith('other/') ? Promise.reject(new Error('locked')) : del(name))
      await withKeychain.remove('other')
      await withKeychain.remove('dialog')
      expect([...keychain.values.keys()]).toEqual(['other/_a'])
    })

    it('does not delete a secret entered after a reinstall while the old ones are still being deleted', async () => {
      await withKeychain.setWithSecrets('dialog', '_a', 'old a')
      await withKeychain.setWithSecrets('dialog', '_b', 'old b')
      const pending = deferred()
      const del = keychain.delete.bind(keychain)
      keychain.delete = (name) => (name === 'dialog/_a' ? pending.promise.then(() => del(name)) : del(name))

      const removed = withKeychain.remove('dialog')
      const entered = withKeychain.setWithSecrets('dialog', '_b', 'new b')
      await flush()
      pending.resolve()
      await Promise.all([removed, entered])

      expect([...keychain.values.entries()]).toEqual([['dialog/_b', '"new b"']])
      expect(onDisk()).toEqual({ $keychain: ['_b'] })
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _b: 'new b' })
    })

    it('is not undone by a secret that was being stored while the data was removed', async () => {
      const pending = deferred()
      const set = keychain.set.bind(keychain)
      keychain.set = (name, value) => pending.promise.then(() => set(name, value))
      const storing = withKeychain.setWithSecrets('dialog', '_k', 'sk-secret').catch((e: Error) => e.message)
      const queued = withKeychain.setWithSecrets('dialog', 'language', 'de').catch((e: Error) => e.message)
      await flush()

      const removed = withKeychain.remove('dialog')
      pending.resolve()
      await removed

      expect(await storing).toMatch(/uninstalled/)
      expect(await queued).toMatch(/uninstalled/)
      expect(existsSync(folder())).toBe(false)
      expect(keychain.values.size).toBe(0)
    })

    it('is not undone by a secret whose storing then fails', async () => {
      const pending = deferred()
      keychain.set = () => pending.promise
      const storing = withKeychain.setWithSecrets('dialog', '_k', 'sk-secret').catch((e: Error) => e.message)
      await flush()
      const removed = withKeychain.remove('dialog')
      pending.reject(new Error('The keychain did not answer.'))
      await removed
      expect(await storing).toMatch(/did not answer/)
      expect(existsSync(folder())).toBe(false)
    })

    it('has nothing to delete without a keychain', async () => {
      await settings.setWithSecrets('dialog', '_a', 'x')
      await settings.remove('dialog')
      expect(existsSync(folder())).toBe(false)
    })
  })

  describe('plug-ins among themselves', () => {
    it("does not make a plug-in wait for another plug-in's keychain call", async () => {
      const pending = deferred()
      const set = keychain.set.bind(keychain)
      keychain.set = (name, value) => (name.startsWith('slow/') ? pending.promise.then(() => set(name, value)) : set(name, value))
      const slow = withKeychain.setWithSecrets('slow', '_k', 'x')
      await withKeychain.setWithSecrets('quick', '_k', 'y')
      expect(keychain.values.get('quick/_k')).toBe('"y"')
      expect(keychain.values.has('slow/_k')).toBe(false)
      pending.resolve()
      await slow
      expect(keychain.values.get('slow/_k')).toBe('"x"')
    })

    it("does not let a plug-in's failure start a pause for the others", async () => {
      const set = keychain.set.bind(keychain)
      keychain.set = (name, value) => (name.startsWith('a/') ? Promise.reject(new Error('locked')) : set(name, value))
      await expect(withKeychain.setWithSecrets('a', '_k', 'x')).rejects.toThrow('locked')
      await withKeychain.setWithSecrets('b', '_k', 'y')
      expect(keychain.values.get('b/_k')).toBe('"y"')
    })

    it('keeps the calls of one plug-in in order', async () => {
      const pending = deferred()
      const set = keychain.set.bind(keychain)
      keychain.set = (name, value) => pending.promise.then(() => set(name, value))
      const first = withKeychain.setWithSecrets('dialog', '_k', 'first')
      const second = withKeychain.setWithSecrets('dialog', '_k', 'second')
      pending.resolve()
      await Promise.all([first, second])
      expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _k: 'second' })
    })
  })
})
