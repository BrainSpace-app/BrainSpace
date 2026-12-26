import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { SecretStore } from './secrets'

const SECURITY = '/usr/bin/security'
const NOT_FOUND = 44
const PART_LENGTH = 3000
const INLINE = 'value:'
const PARTS = 'parts:'

export interface ToolResult {
  code: number
  stdout: string
}

export type SecurityTool = (args: string[], input?: string) => Promise<ToolResult>

export function securityTool(timeoutMs: number): SecurityTool {
  return (args, input = '') =>
    new Promise((resolve, reject) => {
      const child = execFile(SECURITY, args, { timeout: timeoutMs, encoding: 'utf8' }, (error, stdout) => {
        if (child.signalCode) reject(new Error('The keychain did not answer.'))
        else if (error && typeof error.code !== 'number') reject(new Error('The keychain could not be opened.'))
        else resolve({ code: child.exitCode ?? 0, stdout })
      })
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    })
}

const encodeSpecial = (name: string): string => name.replace(/["\\\r\n\0]/g, encodeURIComponent)

const quoted = (text: string): string => `"${encodeSpecial(text)}"`

function splitText(text: string): string[] {
  const parts: string[] = []
  for (let start = 0; start < text.length; start += PART_LENGTH) parts.push(text.slice(start, start + PART_LENGTH))
  return parts
}

function partAccounts(name: string, head: string | null): string[] {
  if (!head?.startsWith(PARTS)) return []
  const [count, id] = head.slice(PARTS.length).split(':')
  return Array.from({ length: Number(count) }, (_, i) => `${name}#${id}-${i + 1}`)
}

export class MacKeychain implements SecretStore {
  private readonly service: string

  constructor(
    legacyService: string,
    private readonly legacy: SecretStore,
    private readonly tool: SecurityTool
  ) {
    this.service = `${legacyService} 2`
  }

  async get(name: string): Promise<string | null> {
    const head = await this.read(name)
    if (head !== null) return this.valueOf(name, head)
    const old = await this.legacy.get(name)
    if (old !== null) await this.set(name, old).catch(() => {})
    return old
  }

  async set(name: string, value: string): Promise<void> {
    const before = await this.read(name)
    const encoded = Buffer.from(value, 'utf8').toString('base64')
    const parts = encoded.length > PART_LENGTH ? splitText(encoded) : []
    const head = parts.length ? `${PARTS}${parts.length}:${randomUUID()}` : INLINE + encoded
    const accounts = partAccounts(name, head)
    try {
      for (const [i, part] of parts.entries()) await this.write(accounts[i], part)
    } catch (e) {
      await this.discard(accounts)
      throw e
    }
    await this.writeHead(name, head, accounts)
    await this.discard(partAccounts(name, before))
    await this.legacy.delete(name).catch(() => {})
  }

  async delete(name: string): Promise<void> {
    const head = await this.read(name)
    await this.legacy.delete(name)
    if (head === null) return
    await this.remove(name)
    await this.discard(partAccounts(name, head))
  }

  private async valueOf(name: string, head: string): Promise<string> {
    if (head.startsWith(INLINE)) return Buffer.from(head.slice(INLINE.length), 'base64').toString('utf8')
    const parts = await Promise.all(partAccounts(name, head).map((account) => this.read(account)))
    if (!parts.length || parts.includes(null)) throw new Error('The keychain entry is incomplete.')
    return Buffer.from(parts.join(''), 'base64').toString('utf8')
  }

  private async read(account: string): Promise<string | null> {
    const { code, stdout } = await this.tool(['find-generic-password', '-s', this.service, '-a', encodeSpecial(account), '-w'])
    if (code === NOT_FOUND) return null
    if (code !== 0) throw new Error(`The keychain could not be read (${code}).`)
    return stdout.trimEnd()
  }

  private async write(account: string, text: string): Promise<void> {
    await this.tool(['-i'], `add-generic-password -U -s ${quoted(this.service)} -a ${quoted(account)} -w ${quoted(text)}\n`)
    if ((await this.read(account)) !== text) throw new Error('The keychain did not keep the value.')
  }

  private async writeHead(name: string, head: string, accounts: string[]): Promise<void> {
    try {
      await this.write(name, head)
    } catch (e) {
      const stored = await this.read(name).catch(() => undefined)
      if (stored === head) return
      if (stored !== undefined) await this.discard(accounts)
      throw e
    }
  }

  private async remove(account: string): Promise<void> {
    const { code } = await this.tool(['delete-generic-password', '-s', this.service, '-a', encodeSpecial(account)])
    if (code !== 0 && code !== NOT_FOUND) throw new Error(`The keychain entry could not be deleted (${code}).`)
  }

  private async discard(accounts: string[]): Promise<void> {
    await Promise.allSettled(accounts.map((account) => this.remove(account)))
  }
}
