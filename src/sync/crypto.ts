import { argon2id } from 'hash-wasm'
import type { BlobKind, Codec, Files } from './files'

// End-to-end encryption of a sync target, with the runtime's WebCrypto only.
//
// - The vault key (random, 256 bit) belongs to the target. keys.json holds it wrapped with a key derived from the
//   sync password with Argon2id, which whoever holds the files can only guess at the cost of memory as well as time; the recovery key is the vault key itself, written as text.
// - Each document has its own key (random), stored next to it wrapped with the vault key. Every blob names the key
//   it was encrypted with, so a document can get a new key later, and a document can be shared by wrapping its key
//   for someone else without giving away the vault key.
// - Blobs are AES-256-GCM; the document and the kind of blob are authenticated with them, so a blob moved to
//   another document or renamed to another kind does not open.
// - Images are stored under a keyed hash of their content, so their names tell nothing about the content.

const text = new TextEncoder()
const MAGIC = text.encode('BSE1')
const KEY_MAGIC = text.encode('BSK1')
const KEY_ID_BYTES = 8
const NONCE_BYTES = 12

/** What deriving the key from a password costs, per guess too: 64 MiB of memory, three passes. */
export interface Argon2Cost {
  /** KiB */
  memory: number
  iterations: number
  parallelism: number
}

export const ARGON2_COST: Argon2Cost = { memory: 64 * 1024, iterations: 3, parallelism: 1 }

type Bytes = Uint8Array<ArrayBuffer>

const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n))
const hex = (data: Uint8Array): string => [...data].map((b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (value: string): Bytes => new Uint8Array(value.match(/../g)?.map((b) => parseInt(b, 16)) ?? [])
const base64 = (data: Uint8Array): string => btoa(String.fromCharCode(...data))
const fromBase64 = (value: string): Bytes => Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
const own = (data: Uint8Array): Bytes => new Uint8Array(data)

const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const aesKey = (raw: Uint8Array): Promise<CryptoKey> => crypto.subtle.importKey('raw', own(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])

async function encrypt(key: CryptoKey, data: Uint8Array, aad: Uint8Array): Promise<{ nonce: Bytes; data: Bytes }> {
  const nonce = random(NONCE_BYTES)
  return { nonce, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: own(aad) }, key, own(data))) }
}

async function decrypt(key: CryptoKey, nonce: Uint8Array, data: Uint8Array, aad: Uint8Array): Promise<Bytes | null> {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: own(nonce), additionalData: own(aad) }, key, own(data)))
  } catch {
    return null
  }
}

// --- the vault key ---

type Kdf = { name: 'Argon2id'; salt: string } & Argon2Cost

interface KeysFile {
  version: 1
  kdf: Kdf
  /** The vault key, encrypted with the key derived from the password. */
  vault: { nonce: string; data: string }
  /** A fixed text encrypted with the vault key, to tell a right recovery key from a wrong one. */
  check: { nonce: string; data: string }
}

const VAULT_AAD = text.encode('brainspace-vault')
const CHECK_AAD = text.encode('brainspace-vault-check')
const CHECK_TEXT = text.encode('brainspace')

async function passwordKey(password: string, kdf: Kdf): Promise<CryptoKey> {
  const secret = text.encode(password.normalize('NFKC'))
  const salt = fromBase64(kdf.salt)
  const raw = await argon2id({ password: secret, salt, memorySize: kdf.memory, iterations: kdf.iterations, parallelism: kdf.parallelism, hashLength: 32, outputType: 'binary' })
  return aesKey(raw)
}

async function wrapVault(vault: Uint8Array, password: string, cost: Argon2Cost): Promise<KeysFile> {
  const kdf: Kdf = { name: 'Argon2id', ...cost, salt: base64(random(16)) }
  const wrapped = await encrypt(await passwordKey(password, kdf), vault, VAULT_AAD)
  const check = await encrypt(await aesKey(vault), CHECK_TEXT, CHECK_AAD)
  return {
    version: 1,
    kdf,
    vault: { nonce: base64(wrapped.nonce), data: base64(wrapped.data) },
    check: { nonce: base64(check.nonce), data: base64(check.data) }
  }
}

async function readKeys(files: Files): Promise<KeysFile> {
  const data = await files.read('keys.json')
  if (!data) throw new Error('The sync target is encrypted, but its keys.json is missing. It may not have arrived here yet.')
  const keys = JSON.parse(new TextDecoder().decode(data)) as KeysFile
  if (keys.version !== 1 || keys.kdf?.name !== 'Argon2id') throw new Error('This sync target was encrypted by a newer BrainSpace. Update BrainSpace to use it.')
  return keys
}

// the recovery key: the vault key in Crockford's base32 (no I, L, O, U), in groups of four
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function recoveryKey(vault: Uint8Array): string {
  let bits = ''
  for (const b of vault) bits += b.toString(2).padStart(8, '0')
  const chars = bits.match(/.{1,5}/g)!.map((chunk) => ALPHABET[parseInt(chunk.padEnd(5, '0'), 2)])
  return chars.join('').match(/.{1,4}/g)!.join('-')
}

/** The vault key a recovery key stands for, or null when it is not one. */
export function parseRecoveryKey(value: string): Uint8Array | null {
  const clean = value.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (clean.length !== 52 || [...clean].some((c) => !ALPHABET.includes(c))) return null
  const bits = [...clean].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('')
  return new Uint8Array(bits.slice(0, 256).match(/.{8}/g)!.map((b) => parseInt(b, 2)))
}

/** Sets up encryption on a new target; returns its vault key. */
export async function createVault(files: Files, password: string, cost = ARGON2_COST): Promise<Uint8Array> {
  const vault = random(32)
  await files.write('keys.json', text.encode(JSON.stringify(await wrapVault(vault, password, cost), null, 2)))
  return vault
}

/** The vault key of an encrypted target, from the sync password or the recovery key. */
export async function unlockVault(files: Files, secret: string): Promise<Uint8Array> {
  const keys = await readKeys(files)
  const byPassword = await decrypt(await passwordKey(secret, keys.kdf), fromBase64(keys.vault.nonce), fromBase64(keys.vault.data), VAULT_AAD)
  if (byPassword) return byPassword
  const recovered = parseRecoveryKey(secret)
  if (recovered && (await decrypt(await aesKey(recovered), fromBase64(keys.check.nonce), fromBase64(keys.check.data), CHECK_AAD))) return recovered
  throw new Error('Wrong sync password or recovery key.')
}

const LOCAL_AAD = text.encode('brainspace-local-secrets')

/** Encrypts something of this device's with the vault key, so that only the sync password opens it again. */
export async function sealWithVault(vault: Uint8Array, value: string): Promise<string> {
  const sealed = await encrypt(await aesKey(vault), text.encode(value), LOCAL_AAD)
  return base64(concat(sealed.nonce, sealed.data))
}

/** What `sealWithVault` sealed, or null when it was sealed with another vault key or changed. */
export async function openWithVault(vault: Uint8Array, sealed: string): Promise<string | null> {
  const bytes = fromBase64(sealed)
  const data = await decrypt(await aesKey(vault), bytes.subarray(0, NONCE_BYTES), bytes.subarray(NONCE_BYTES), LOCAL_AAD)
  return data && new TextDecoder().decode(data)
}

/** Sets another password; the vault key, and with it the recovery key and what the other devices hold, stays. */
export async function changePassword(files: Files, vault: Uint8Array, password: string, cost = ARGON2_COST): Promise<void> {
  await files.write('keys.json', text.encode(JSON.stringify(await wrapVault(vault, password, cost), null, 2)), { replace: true })
}

// --- blobs ---

interface DocKey {
  id: string
  aes: CryptoKey
  mac: CryptoKey
}

const KEY_FILE = /^([0-9a-f]{16})\.key$/

/** Encrypts what goes to the target and decrypts what comes from it. */
export class EncryptedCodec implements Codec {
  readonly encryption = 'aes-256-gcm'
  private readonly vault: Promise<CryptoKey>
  /** The keys of each document, in the order every device sees them: the first one is the one to write with. */
  private readonly keys = new Map<string, DocKey[]>()
  /** When each document's keys were last listed for its images. */
  private readonly listed = new Map<string, number>()

  constructor(
    private readonly files: Files,
    vault: Uint8Array
  ) {
    this.vault = aesKey(vault)
  }

  private keyAad(doc: string, id: string): Uint8Array {
    return text.encode(`key|${doc}|${id}`)
  }

  private async load(doc: string, id: string): Promise<DocKey | null> {
    const blob = await this.files.read(`docs/${doc}/keys/${id}.key`)
    if (!blob || blob.length <= KEY_MAGIC.length + NONCE_BYTES || !KEY_MAGIC.every((b, i) => blob[i] === b)) return null
    const nonce = blob.subarray(KEY_MAGIC.length, KEY_MAGIC.length + NONCE_BYTES)
    const raw = await decrypt(await this.vault, nonce, blob.subarray(KEY_MAGIC.length + NONCE_BYTES), this.keyAad(doc, id))
    if (!raw) return null
    return { id, aes: await aesKey(raw), mac: await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) }
  }

  /** The document's keys; reads the target again when `refresh`, or when `need` is not among the known ones. */
  private async docKeys(doc: string, options: { refresh?: boolean; need?: string } = {}): Promise<DocKey[]> {
    const known = this.keys.get(doc)
    if (known && !options.refresh && (!options.need || known.some((k) => k.id === options.need))) return known
    const ids = (await this.files.list(`docs/${doc}/keys`)).map((name) => KEY_FILE.exec(name)?.[1]).filter((id): id is string => !!id).sort()
    const keys: DocKey[] = []
    for (const id of ids) {
      const key = known?.find((k) => k.id === id) ?? (await this.load(doc, id))
      if (key) keys.push(key)
    }
    this.keys.set(doc, keys)
    return keys
  }

  /** The key to write with; makes the document's first key when it has none. */
  private async writeKey(doc: string): Promise<DocKey> {
    const [first] = await this.docKeys(doc)
    if (first) return first
    const id = hex(random(KEY_ID_BYTES))
    const wrapped = await encrypt(await this.vault, random(32), this.keyAad(doc, id))
    await this.files.write(`docs/${doc}/keys/${id}.key`, concat(KEY_MAGIC, wrapped.nonce, wrapped.data))
    // another device may have made one at the same time: both stay, and all use the first by name
    const keys = await this.docKeys(doc, { refresh: true })
    if (!keys.length) throw new Error('The document key could not be written to the sync target.')
    return keys[0]
  }

  private aad(doc: string, kind: BlobKind): Uint8Array {
    return text.encode(`${kind}|${doc}`)
  }

  async seal(doc: string, kind: BlobKind, data: Uint8Array): Promise<Uint8Array> {
    const key = await this.writeKey(doc)
    const sealed = await encrypt(key.aes, data, this.aad(doc, kind))
    return concat(MAGIC, fromHex(key.id), sealed.nonce, sealed.data)
  }

  async open(doc: string, kind: BlobKind, blob: Uint8Array): Promise<Uint8Array | null> {
    const head = MAGIC.length + KEY_ID_BYTES + NONCE_BYTES
    if (blob.length <= head || !MAGIC.every((b, i) => blob[i] === b)) return null
    const id = hex(blob.subarray(MAGIC.length, MAGIC.length + KEY_ID_BYTES))
    const key = (await this.docKeys(doc, { need: id })).find((k) => k.id === id)
    if (!key) return null
    return decrypt(key.aes, blob.subarray(MAGIC.length + KEY_ID_BYTES, head), blob.subarray(head), this.aad(doc, kind))
  }

  async mediaIds(doc: string, hash: string): Promise<string[]> {
    await this.writeKey(doc)
    // another device may have added a key since; looking again now and then is enough
    const stale = Date.now() - (this.listed.get(doc) ?? 0) > 30_000
    if (stale) this.listed.set(doc, Date.now())
    const keys = await this.docKeys(doc, { refresh: stale })
    return Promise.all(keys.map(async (key) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', key.mac, text.encode(hash))))))
  }
}
