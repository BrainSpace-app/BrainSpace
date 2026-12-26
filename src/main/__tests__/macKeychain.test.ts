import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MacKeychain, securityTool, type SecurityTool } from '../macKeychain'
import { MemorySecrets } from '../secrets'

class FakeTool {
  readonly entries = new Map<string, string>()
  readonly calls: string[][] = []
  refuse: (account: string) => boolean = () => false
  code: number | null = null
  failedReadsAfterHead = 0
  private failing = 0

  readonly run: SecurityTool = (args, input = '') => {
    this.calls.push(args)
    if (this.code !== null) return Promise.resolve({ code: this.code, stdout: '' })
    if (args[0] === '-i') {
      expect(input.length).toBeLessThan(4096)
      const [, service, account, value] = /-s "(.*)" -a "(.*)" -w "(.*)"\n$/.exec(input)!
      if (!this.refuse(account)) this.entries.set(`${service}|${account}`, value)
      if (!account.includes('#')) this.failing = this.failedReadsAfterHead
      return Promise.resolve({ code: 0, stdout: '' })
    }
    if (this.failing > 0 && args[0] === 'find-generic-password') {
      this.failing--
      return Promise.resolve({ code: 36, stdout: '' })
    }
    const key = `${args[2]}|${args[4]}`
    const value = this.entries.get(key)
    if (value === undefined) return Promise.resolve({ code: 44, stdout: '' })
    if (args[0] === 'delete-generic-password') this.entries.delete(key)
    return Promise.resolve({ code: 0, stdout: `${value}\n` })
  }
}

const LONG = 'ä"\\\n$'.repeat(3000)

describe('the keychain on macOS', () => {
  let tool: FakeTool
  let legacy: MemorySecrets
  let keychain: MacKeychain
  beforeEach(() => {
    tool = new FakeTool()
    legacy = new MemorySecrets()
    keychain = new MacKeychain('Test', legacy, tool.run)
  })

  it('gives back what it was given, also when it is long, and null for what it does not have', async () => {
    for (const value of ['', 'sk-secret', '{"a":"ö \\" \n"}', LONG]) {
      await keychain.set('plug/_key', value)
      expect(await keychain.get('plug/_key')).toBe(value)
    }
    expect(await keychain.get('plug/_other')).toBeNull()
  })

  it('never puts a secret into the arguments of the tool', async () => {
    await keychain.set('plug/_key', 'sk-secret')
    await keychain.get('plug/_key')
    const encoded = Buffer.from('sk-secret').toString('base64')
    expect(tool.calls.flat().filter((arg) => arg.includes('sk-secret') || arg.includes(encoded))).toEqual([])
  })

  it('leaves no parts of a long value behind when it is replaced or deleted', async () => {
    await keychain.set('plug/_key', LONG)
    expect(tool.entries.size).toBeGreaterThan(2)
    await keychain.set('plug/_key', 'short')
    expect(tool.entries.size).toBe(1)
    await keychain.set('plug/_key', LONG)
    await keychain.delete('plug/_key')
    expect(tool.entries.size).toBe(0)
  })

  it('keeps the value it had when a new one cannot be stored', async () => {
    await keychain.set('plug/_key', 'before')
    tool.refuse = (account) => account.endsWith('-2')
    await expect(keychain.set('plug/_key', LONG)).rejects.toThrow(/did not keep/)
    expect(await keychain.get('plug/_key')).toBe('before')
    expect(tool.entries.size).toBe(1)
  })

  it('stores a long value although reading it back fails once', async () => {
    await keychain.set('plug/_key', `ö${LONG.slice(1)}`)
    const entries = tool.entries.size
    tool.failedReadsAfterHead = 1
    await keychain.set('plug/_key', LONG)
    expect(await keychain.get('plug/_key')).toBe(LONG)
    expect(tool.entries.size).toBe(entries)
  })

  it('keeps a long value readable when it stays unknown whether it was stored', async () => {
    await keychain.set('plug/_key', 'before')
    tool.failedReadsAfterHead = 2
    await expect(keychain.set('plug/_key', LONG)).rejects.toThrow(/could not be read/)
    expect(await keychain.get('plug/_key')).toBe(LONG)
  })

  it.each([1, 2])('moves a long old entry although reading it back fails %i times', async (failures) => {
    legacy.values.set('plug/_key', LONG)
    tool.failedReadsAfterHead = failures
    expect(await keychain.get('plug/_key')).toBe(LONG)
    expect(await keychain.get('plug/_key')).toBe(LONG)
  })

  it('leaves no parts behind when the entry that names them is refused', async () => {
    await keychain.set('plug/_key', 'before')
    tool.refuse = (account) => !account.includes('#')
    await expect(keychain.set('plug/_key', LONG)).rejects.toThrow(/did not keep/)
    expect(await keychain.get('plug/_key')).toBe('before')
    expect(tool.entries.size).toBe(1)
  })

  it('moves an entry of an older version once and does not ask the old one again', async () => {
    legacy.values.set('plug/_key', 'old')
    const asked = vi.spyOn(legacy, 'get')
    expect(await keychain.get('plug/_key')).toBe('old')
    expect(legacy.values.size).toBe(0)
    expect(await new MacKeychain('Test', legacy, tool.run).get('plug/_key')).toBe('old')
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('gives out the old entry and keeps it when it cannot be moved', async () => {
    legacy.values.set('plug/_key', 'old')
    tool.refuse = () => true
    expect(await keychain.get('plug/_key')).toBe('old')
    expect(legacy.values.get('plug/_key')).toBe('old')
  })

  it('deletes the old entry too, so that a deleted secret does not come back', async () => {
    legacy.values.set('plug/_key', 'old')
    await keychain.delete('plug/_key')
    expect(await keychain.get('plug/_key')).toBeNull()
  })

  it('reports a locked keychain and does not ask the old entry then', async () => {
    const asked = vi.spyOn(legacy, 'get')
    tool.code = 36
    await expect(keychain.get('plug/_key')).rejects.toThrow(/could not be read/)
    await expect(keychain.delete('plug/_key')).rejects.toThrow(/could not be read/)
    expect(asked).not.toHaveBeenCalled()
  })
})

describe.runIf(process.platform === 'darwin')('the keychain on macOS, with the real tool', () => {
  let folder: string
  let path: string
  let tool: SecurityTool
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'brainspace-keychain-'))
    path = join(folder, 'test.keychain-db')
    execFileSync('/usr/bin/security', ['create-keychain', '-p', 'test', path])
    execFileSync('/usr/bin/security', ['unlock-keychain', '-p', 'test', path])
    const real = securityTool(10_000)
    tool = (args, input) => (args[0] === '-i' ? real(args, input!.replace(/\n$/, ` "${path}"\n`)) : real([...args, path]))
  })
  afterAll(() => {
    execFileSync('/usr/bin/security', ['delete-keychain', path])
    rmSync(folder, { recursive: true, force: true })
  })

  it('stores, replaces, reads and deletes values', async () => {
    const keychain = new MacKeychain('BrainSpace test', new MemorySecrets(), tool)
    for (const value of ['{"key":"ö \\" \' $HOME"}', LONG, 'short']) {
      await keychain.set('a b/_"key"', value)
      expect(await keychain.get('a b/_"key"')).toBe(value)
    }
    await keychain.delete('a b/_"key"')
    expect(await keychain.get('a b/_"key"')).toBeNull()
  })
})
