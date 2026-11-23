import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginSettings } from '../pluginStore'
import { MemorySecrets, type SecretStore } from '../secrets'

const fsHooks = vi.hoisted(() => ({ failChmod: false }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    chmodSync: (...args: Parameters<typeof actual.chmodSync>) => {
      if (fsHooks.failChmod) throw new Error('EPERM')
      return actual.chmodSync(...args)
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
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('PluginSettings', () => {
  it('keeps other keys, removes a key with null and hides "_" keys from the window', () => {
    settings.set('dialog', 'language', 'de')
    settings.set('dialog', '_openaiKey', 'sk-secret')
    settings.set('dialog', 'speed', 2)
    settings.set('dialog', 'speed', null)
    expect(settings.all('dialog')).toEqual({ language: 'de', _openaiKey: 'sk-secret' })
    expect(settings.visible('dialog')).toEqual({ language: 'de' })
  })

  it('refuses invalid keys', () => {
    for (const key of ['', '1a', '__x', 'a b', 'a'.repeat(65)]) {
      expect(() => settings.set('dialog', key, 1)).toThrow('invalid setting')
    }
    expect(settings.exists('dialog')).toBe(false)
  })

  it('leaves no temporary file behind', () => {
    settings.set('dialog', 'a', 1)
    settings.set('dialog', 'a', 2)
    expect(readdirSync(folder())).toEqual(['settings.json'])
  })

  describe.skipIf(process.platform === 'win32')('file modes', () => {
    let umask: number

    beforeEach(() => {
      umask = process.umask(0)
    })

    afterEach(() => {
      process.umask(umask)
    })

    it('writes the folder as 0700 and the file as 0600 whatever the umask', () => {
      settings.set('dialog', '_openaiKey', 'sk-secret')
      expect(modeOf(folder())).toBe(0o700)
      expect(modeOf(file())).toBe(0o600)
    })

    it('does not leave a leftover temporary file readable by others', () => {
      mkdirSync(folder(), { mode: 0o755 })
      writeFileSync(`${file()}.tmp`, 'old', { mode: 0o644 })
      settings.set('dialog', 'a', 1)
      expect(existsSync(`${file()}.tmp`)).toBe(false)
      expect(modeOf(file())).toBe(0o600)
    })

    it.each(['all', 'set'] as const)('tightens an existing 0644 file in a 0755 folder on %s', (call) => {
      mkdirSync(folder(), { mode: 0o755 })
      writeFileSync(file(), JSON.stringify({ _openaiKey: 'sk-secret' }), { mode: 0o644 })
      chmodSync(folder(), 0o755)
      chmodSync(file(), 0o644)

      if (call === 'all') expect(settings.all('dialog')).toEqual({ _openaiKey: 'sk-secret' })
      else settings.set('dialog', 'a', 1)

      expect(modeOf(folder())).toBe(0o700)
      expect(modeOf(file())).toBe(0o600)
      expect(JSON.parse(readFileSync(file(), 'utf8'))).toMatchObject({ _openaiKey: 'sk-secret' })
    })

    it('still reads the settings when chmod fails', () => {
      mkdirSync(folder(), { mode: 0o755 })
      writeFileSync(file(), JSON.stringify({ a: 1 }), { mode: 0o644 })
      fsHooks.failChmod = true
      expect(settings.all('dialog')).toEqual({ a: 1 })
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
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    await withKeychain.setWithSecrets('dialog', '_other', { a: 1 })
    await withKeychain.setWithSecrets('dialog', 'language', 'de')
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', _other: { a: 1 }, language: 'de' })
    expect(withKeychain.all('dialog')).toEqual({ language: 'de' })
    expect(withKeychain.visible('dialog')).toEqual({ language: 'de' })
  })

  it('keeps the index when the window sets another key', async () => {
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    withKeychain.set('dialog', 'language', 'de')
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', language: 'de' })
  })

  it('removes the entry and the index with null', async () => {
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    await new PluginSettings(root, keychain).setWithSecrets('dialog', '_openaiKey', null)
    expect(keychain.values.size).toBe(0)
    expect(onDisk()).toEqual({})
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({})
  })

  it('treats non-secret keys as before, without the keychain', async () => {
    await withKeychain.setWithSecrets('dialog', 'language', 'de')
    await withKeychain.setWithSecrets('dialog', 'speed', 2)
    await withKeychain.setWithSecrets('dialog', 'speed', null)
    expect(onDisk()).toEqual({ language: 'de' })
    expect(keychain.values.size).toBe(0)
  })

  it('refuses invalid keys', async () => {
    for (const key of ['', '__x', '$keychain', 'a b']) await expect(withKeychain.setWithSecrets('dialog', key, 1)).rejects.toThrow('invalid setting')
  })

  it('moves a value from an older file into the keychain, reading it back before it leaves the file', async () => {
    settings.set('dialog', '_openaiKey', 'sk-secret')
    settings.set('dialog', 'language', 'de')
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', language: 'de' })
    expect(keychain.values.get('dialog/_openaiKey')).toBe('"sk-secret"')
    expect(onDisk()).toEqual({ language: 'de', $keychain: ['_openaiKey'] })
  })

  it('moves the old values on a write, too', async () => {
    settings.set('dialog', '_old', 'x')
    await withKeychain.setWithSecrets('dialog', '_new', 'y')
    expect(onDisk()).toEqual({ $keychain: ['_old', '_new'] })
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _old: 'x', _new: 'y' })
  })

  it('leaves a value in the file when the keychain does not keep it', async () => {
    settings.set('dialog', '_openaiKey', 'sk-secret')
    keychain.get = () => Promise.resolve(null)
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
    expect(onDisk()).toEqual({ _openaiKey: 'sk-secret', $keychain: ['_openaiKey'] })
  })

  it('lists a key in the index before the keychain gets it, so a value that cannot be confirmed is not orphaned', async () => {
    keychain.get = () => Promise.resolve(null)
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'sk-secret')
    expect(keychain.values.get('dialog/_openaiKey')).toBe('"sk-secret"')
    expect(onDisk()).toEqual({ _openaiKey: 'sk-secret', $keychain: ['_openaiKey'] })
    keychain.get = MemorySecrets.prototype.get.bind(keychain)
    await new PluginSettings(root, keychain).setWithSecrets('dialog', '_openaiKey', null)
    expect(keychain.values.size).toBe(0)
    expect(onDisk()).toEqual({})
  })

  it('leaves a value in the file when the keychain throws, and asks it only once', async () => {
    settings.set('dialog', '_openaiKey', 'sk-secret')
    const store = failing()
    const set = vi.spyOn(store, 'set')
    const broken = new PluginSettings(root, store)
    expect(await broken.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
    await broken.setWithSecrets('dialog', '_other', 'y')
    expect(await broken.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', _other: 'y' })
    expect(onDisk()).toEqual({ _openaiKey: 'sk-secret', _other: 'y', $keychain: ['_openaiKey'] })
    expect(set).toHaveBeenCalledTimes(1)
  })

  it('leaves a value in the file without a keychain, and moves it once there is one', async () => {
    settings.set('dialog', '_openaiKey', 'sk-secret')
    const without = new PluginSettings(root, null)
    expect(await without.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
    await without.setWithSecrets('dialog', '_other', 'y')
    expect(onDisk()).toEqual({ _openaiKey: 'sk-secret', _other: 'y' })

    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret', _other: 'y' })
    expect(onDisk()).toEqual({ $keychain: ['_openaiKey', '_other'] })
    expect(keychain.values.size).toBe(2)
  })

  it('writes a secret to the file when the keychain fails, and prefers it to an older keychain value', async () => {
    await withKeychain.setWithSecrets('dialog', '_openaiKey', 'old')
    const broken = new PluginSettings(root, failing())
    await broken.setWithSecrets('dialog', '_openaiKey', 'new')
    expect(onDisk()).toEqual({ $keychain: ['_openaiKey'], _openaiKey: 'new' })
    expect(await broken.allWithSecrets('dialog')).toEqual({ _openaiKey: 'new' })
  })

  it('leaves out an indexed key whose entry is missing or cannot be read', async () => {
    await withKeychain.setWithSecrets('dialog', '_a', 'x')
    await withKeychain.setWithSecrets('dialog', '_b', 'y')
    keychain.values.delete('dialog/_a')
    expect(await new PluginSettings(root, keychain).allWithSecrets('dialog')).toEqual({ _b: 'y' })
    expect(await new PluginSettings(root, failing()).allWithSecrets('dialog')).toEqual({})
  })

  it('ignores a "_" key that is neither in the file nor in the index', async () => {
    keychain.values.set('dialog/_stray', '"x"')
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({})
  })

  it('keeps a secret that cannot be deleted from the keychain and says so', async () => {
    await withKeychain.setWithSecrets('dialog', '_a', 'x')
    const broken = new PluginSettings(root, failing())
    await expect(broken.setWithSecrets('dialog', '_a', null)).rejects.toThrow('locked')
    expect(onDisk()).toEqual({ $keychain: ['_a'] })
  })

  it('removes the file copy of a secret even when the keychain cannot delete it, keeps it in the index and deletes it on a retry', async () => {
    await withKeychain.setWithSecrets('dialog', '_a', 'x')
    settings.set('dialog', '_a', 'newer')
    const broken = new PluginSettings(root, failing())
    await expect(broken.setWithSecrets('dialog', '_a', null)).rejects.toThrow()
    expect(onDisk()).toEqual({ $keychain: ['_a'] })
    expect(keychain.values.size).toBe(1)
    await withKeychain.setWithSecrets('dialog', '_a', null)
    expect(keychain.values.size).toBe(0)
    expect(onDisk()).toEqual({})
  })

  it('lists the indexed keys and deletes those entries of one plug-in only, going on when one fails', async () => {
    await withKeychain.setWithSecrets('dialog', '_a', 'x')
    await withKeychain.setWithSecrets('dialog', '_b', 'y')
    await withKeychain.setWithSecrets('other', '_a', 'z')
    expect(withKeychain.secretKeys('dialog')).toEqual(['_a', '_b'])
    await withKeychain.deleteSecrets('dialog', withKeychain.secretKeys('dialog'))
    expect([...keychain.values.keys()]).toEqual(['other/_a'])
    await expect(new PluginSettings(root, failing()).deleteSecrets('other', ['_a'])).resolves.toBeUndefined()
  })

  describe('after a failure', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('asks the keychain again after the cooldown, and moves the secrets then', async () => {
      settings.set('dialog', '_openaiKey', 'sk-secret')
      let down = true
      const store: SecretStore = {
        get: (name) => (down ? Promise.reject(new Error('locked')) : keychain.get(name)),
        set: (name, value) => (down ? Promise.reject(new Error('locked')) : keychain.set(name, value)),
        delete: (name) => keychain.delete(name)
      }
      const retrying = new PluginSettings(root, store)
      expect(await retrying.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
      down = false
      vi.advanceTimersByTime(119_000)
      await retrying.allWithSecrets('dialog')
      expect(keychain.values.size).toBe(0)
      vi.advanceTimersByTime(2000)
      expect(await retrying.allWithSecrets('dialog')).toEqual({ _openaiKey: 'sk-secret' })
      expect(keychain.values.get('dialog/_openaiKey')).toBe('"sk-secret"')
      expect(onDisk()).toEqual({ $keychain: ['_openaiKey'] })
    })

    it('is forgotten after a success, so one failure later does not add to an old one', async () => {
      let down = true
      const store: SecretStore = {
        get: (name) => (down ? Promise.reject(new Error('locked')) : keychain.get(name)),
        set: (name, value) => keychain.set(name, value),
        delete: (name) => keychain.delete(name)
      }
      const retrying = new PluginSettings(root, store)
      await retrying.setWithSecrets('dialog', '_a', 'x')
      expect(onDisk()).toEqual({ _a: 'x', $keychain: ['_a'] })
      down = false
      vi.advanceTimersByTime(121_000)
      await retrying.setWithSecrets('dialog', '_b', 'y')
      expect(onDisk()).toEqual({ $keychain: ['_a', '_b'] })
      expect(await retrying.allWithSecrets('dialog')).toEqual({ _a: 'x', _b: 'y' })
    })
  })

  it('does not ask the keychain again for a secret it has, and keeps showing it after the keychain fails', async () => {
    await withKeychain.setWithSecrets('dialog', '_a', 'x')
    const store: SecretStore = { get: (name) => keychain.get(name), set: (n, v) => keychain.set(n, v), delete: (n) => keychain.delete(n) }
    const get = vi.spyOn(store, 'get')
    const reading = new PluginSettings(root, store)
    expect(await reading.allWithSecrets('dialog')).toEqual({ _a: 'x' })
    await reading.allWithSecrets('dialog')
    expect(get).toHaveBeenCalledTimes(1)
    store.get = () => Promise.reject(new Error('locked'))
    await expect(reading.setWithSecrets('dialog', '_b', 'y')).resolves.toBeUndefined()
    expect(await reading.allWithSecrets('dialog')).toEqual({ _a: 'x', _b: 'y' })
  })

  it('does not show a secret again from the cache once it was removed', async () => {
    await withKeychain.setWithSecrets('dialog', '_a', 'x')
    await withKeychain.setWithSecrets('dialog', '_a', null)
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({})
  })

  it('does not lose a value written during a move to the keychain', async () => {
    settings.set('dialog', '_a', 'old')
    const moving = withKeychain.allWithSecrets('dialog')
    await withKeychain.setWithSecrets('dialog', '_a', 'new')
    await moving
    expect(await withKeychain.allWithSecrets('dialog')).toEqual({ _a: 'new' })
  })
})
