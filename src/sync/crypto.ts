import { wordlist } from '@scure/bip39/wordlists/english.js'
import { argon2id } from 'hash-wasm'
import type { BlobKind, Codec, Files } from './files'
import { sha256 } from './transport'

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
// - On a server every user also has a key pair (ECDH P-256). To share a document, its keys are wrapped for the
//   other user's public key; the server passes the wrapped keys on and can open none of them.

const text = new TextEncoder()
const MAGIC = text.encode('BSE1')
/** A blob sealed together with its place on the target (#200): copied to another name, it does not open. */
const PLACED_MAGIC = text.encode('BSE2')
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

async function encrypt(key: CryptoKey, data: Uint8Array, aad: Uint8Array, nonce = random(NONCE_BYTES)): Promise<{ nonce: Bytes; data: Bytes }> {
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
  /** On a server: the user's public key (P-256, raw, base64), which others wrap document keys for. */
  publicKey?: string
  /** Its private key (PKCS #8), encrypted with the vault key. */
  privateKey?: { nonce: string; data: string }
  /** The members this user marked as verified, encrypted with the vault key. */
  verified?: { nonce: string; data: string }
  owners?: { nonce: string; data: string }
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

/** Where a target keeps the wrapped vault key: keys.json in a folder, the user's keys on a server. */
export interface VaultStore {
  read(): Promise<Uint8Array | null>
  write(data: Uint8Array): Promise<void>
}

/** Where a target keeps the documents' wrapped keys. */
export interface KeyStore {
  /** The ids of the document's keys; the first is the one to write with, on every device. */
  list(doc: string): Promise<string[]>
  read(doc: string, id: string): Promise<Uint8Array | null>
  write(doc: string, id: string, wrapped: Uint8Array): Promise<void>
}

const isFiles = (value: Files | VaultStore | KeyStore): value is Files => 'remove' in value

const KEY_FILE = /^([0-9a-f]{16})\.key$/

const fileVault = (files: Files): VaultStore => ({ read: () => files.read('keys.json'), write: (data) => files.write('keys.json', data, { replace: true }) })

const fileKeys = (files: Files): KeyStore => ({
  list: async (doc) => (await files.list(`docs/${doc}/keys`)).map((name) => KEY_FILE.exec(name)?.[1]).filter((id): id is string => !!id).sort(),
  read: (doc, id) => files.read(`docs/${doc}/keys/${id}.key`),
  write: (doc, id, wrapped) => files.write(`docs/${doc}/keys/${id}.key`, wrapped)
})

const vaultOf = (where: Files | VaultStore): VaultStore => (isFiles(where) ? fileVault(where) : where)

async function readKeys(where: Files | VaultStore): Promise<KeysFile> {
  const data = await vaultOf(where).read()
  if (!data) throw new Error('The sync target is encrypted, but its keys are missing. They may not have arrived here yet.')
  const keys = JSON.parse(new TextDecoder().decode(data)) as KeysFile
  if (keys.version !== 1 || keys.kdf?.name !== 'Argon2id') throw new Error('This sync target was encrypted by a newer BrainSpace. Update BrainSpace to use it.')
  return keys
}

const writeKeys = (where: Files | VaultStore, keys: KeysFile): Promise<void> => vaultOf(where).write(text.encode(JSON.stringify(keys, null, 2)))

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

// --- the user's key pair (on a server) ---

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const
const PRIVATE_AAD = text.encode('brainspace-private-key')

/** A user's key pair: others wrap document keys for the public key, the private key opens them. */
export interface KeyPair {
  /** The public key as it is published: raw P-256 point, base64. */
  publicKey: string
  privateKey: CryptoKey
}

async function newKeyPair(vault: Uint8Array): Promise<Pick<KeysFile, 'publicKey' | 'privateKey'>> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const wrapped = await encrypt(await aesKey(vault), new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)), PRIVATE_AAD)
  return {
    publicKey: base64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: { nonce: base64(wrapped.nonce), data: base64(wrapped.data) }
  }
}

/** The user's key pair from the target's keys, opened with the vault key; null when the target has none. */
export async function readKeyPair(where: Files | VaultStore, vault: Uint8Array): Promise<KeyPair | null> {
  const keys = await readKeys(where)
  if (!keys.publicKey || !keys.privateKey) return null
  const raw = await decrypt(await aesKey(vault), fromBase64(keys.privateKey.nonce), fromBase64(keys.privateKey.data), PRIVATE_AAD)
  if (!raw) throw new Error('The key pair on the sync target cannot be opened with this vault key.')
  return { publicKey: keys.publicKey, privateKey: await crypto.subtle.importKey('pkcs8', raw, ECDH, false, ['deriveBits']) }
}

// --- marking a member's key as verified ---

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const
const VERIFIED_AAD = text.encode('brainspace-verified')

/** A member whose key the owner marked as verified: the key then, signed with the owner's key. */
export interface VerifiedUser {
  publicKey: string
  keyVersion: number
  signature: string
}

/** What the owner's signature over a verified member stands for. */
export const verifiedMessage = (name: string, publicKey: string, keyVersion: number): string => `brainspace-verify-v1\n${name}\n${publicKey}\n${keyVersion}`

/** Signs with the user's key pair on the server (the same P-256 key, used as ECDSA). */
export async function signWithKeyPair(where: Files | VaultStore, vault: Uint8Array, message: string): Promise<string> {
  const keys = await readKeys(where)
  if (!keys.privateKey) throw new Error('This device has no key pair on the sync target.')
  const raw = await decrypt(await aesKey(vault), fromBase64(keys.privateKey.nonce), fromBase64(keys.privateKey.data), PRIVATE_AAD)
  if (!raw) throw new Error('The key pair on the sync target cannot be opened with this vault key.')
  const signing = await crypto.subtle.importKey('pkcs8', raw, ECDSA, false, ['sign'])
  return base64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing, text.encode(message))))
}

/** Whether `signature` is a signature of `message` under the public key (a raw P-256 point, base64). */
export async function verifySignature(publicKey: string, message: string, signature: string): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', fromBase64(publicKey), ECDSA, false, ['verify'])
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64(signature), text.encode(message))
}

/** The verified members in these keys, opened with the vault key; empty when there are none. */
const verifiedOf = async (keys: KeysFile, vault: Uint8Array): Promise<Record<string, VerifiedUser>> => {
  if (!keys.verified) return {}
  const raw = await decrypt(await aesKey(vault), fromBase64(keys.verified.nonce), fromBase64(keys.verified.data), VERIFIED_AAD)
  return raw ? (JSON.parse(new TextDecoder().decode(raw)) as Record<string, VerifiedUser>) : {}
}

/** The members marked as verified, from the vault; empty when there are none. */
export async function readVerified(where: Files | VaultStore, vault: Uint8Array): Promise<Record<string, VerifiedUser>> {
  return verifiedOf(await readKeys(where), vault)
}

/**
 * Stores the verified members in the vault, encrypted with the vault key. The change applies to what the same read
 * saw: the write goes with that read's If-Match, so a write by another device meanwhile is refused (412) rather
 * than overwritten with an older map.
 */
export async function writeVerified(where: Files | VaultStore, vault: Uint8Array, change: (verified: Record<string, VerifiedUser>) => Record<string, VerifiedUser>): Promise<void> {
  const keys = await readKeys(where)
  const wrapped = await encrypt(await aesKey(vault), text.encode(JSON.stringify(change(await verifiedOf(keys, vault)))), VERIFIED_AAD)
  await writeKeys(where, { ...keys, verified: { nonce: base64(wrapped.nonce), data: base64(wrapped.data) } })
}

const OWNERS_AAD = text.encode('brainspace-owners')

const ownersOf = async (keys: KeysFile, vault: Uint8Array): Promise<Record<string, string>> => {
  if (!keys.owners) return {}
  const raw = await decrypt(await aesKey(vault), fromBase64(keys.owners.nonce), fromBase64(keys.owners.data), OWNERS_AAD)
  return raw ? (JSON.parse(new TextDecoder().decode(raw)) as Record<string, string>) : {}
}

export async function readOwners(where: Files | VaultStore, vault: Uint8Array): Promise<Record<string, string>> {
  return ownersOf(await readKeys(where), vault)
}

export async function writeOwners(where: Files | VaultStore, vault: Uint8Array, change: (owners: Record<string, string>) => Record<string, string>): Promise<void> {
  const keys = await readKeys(where)
  const before = await ownersOf(keys, vault)
  const next = change(before)
  if (JSON.stringify(next) === JSON.stringify(before)) return
  const wrapped = await encrypt(await aesKey(vault), text.encode(JSON.stringify(next)), OWNERS_AAD)
  await writeKeys(where, { ...keys, owners: { nonce: base64(wrapped.nonce), data: base64(wrapped.data) } })
}

/** A short code of a public key, to compare with its owner by another way than the server. */
export async function fingerprint(publicKey: string): Promise<string> {
  return (await sha256(fromBase64(publicKey))).slice(0, 32).toUpperCase().match(/.{4}/g)!.join('-')
}

/** A public key as words, to read out and compare with its owner by phone or in person. */
export async function fingerprintWords(publicKey: string): Promise<string> {
  const hash = fromHex(await sha256(fromBase64(publicKey)))
  let bits = ''
  for (let i = 0; i < 16; i++) bits += hash[i].toString(2).padStart(8, '0')
  const words: string[] = []
  // 11 bits per word, as in a sync password: eleven words, the first 121 bits of the hash
  for (let i = 0; i + 11 <= bits.length; i += 11) words.push(wordlist[parseInt(bits.slice(i, i + 11), 2)])
  return words.join(' ')
}

/** Sets up encryption on a new target; returns its vault key. With `keyPair` the user gets a key pair too (servers). */
export async function createVault(where: Files | VaultStore, password: string, cost = ARGON2_COST, options: { keyPair?: boolean } = {}): Promise<Uint8Array> {
  const vault = random(32)
  await writeKeys(where, { ...(await wrapVault(vault, password, cost)), ...(options.keyPair ? await newKeyPair(vault) : {}) })
  return vault
}

/** The vault key of an encrypted target, from the sync password or the recovery key. */
export async function unlockVault(where: Files | VaultStore, secret: string): Promise<Uint8Array> {
  const keys = await readKeys(where)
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

/** Sets another password; the vault key, and with it the recovery key, the key pair, the verified members and what the other devices hold, stays. */
export async function changePassword(where: Files | VaultStore, vault: Uint8Array, password: string, cost = ARGON2_COST): Promise<void> {
  const { publicKey, privateKey, verified, owners } = await readKeys(where)
  await writeKeys(where, { ...(await wrapVault(vault, password, cost)), ...(publicKey && privateKey ? { publicKey, privateKey } : {}), ...(verified ? { verified } : {}), ...(owners ? { owners } : {}) })
}

// --- document keys ---

interface DocKey {
  id: string
  /** The key itself, to wrap it for someone the document is shared with. */
  raw: Bytes
  aes: CryptoKey
  mac: CryptoKey
  from: KeySource
}

type KeySource = 'self' | 'owner' | 'unproven'

export interface KnownKeys {
  write: string
  older: string[]
}

export interface KeyTrust {
  unproven(doc: string): 'refuse' | 'refuse-and-wait' | 'known' | 'read' | 'adopt'
  senders(doc: string): Promise<readonly string[]>
  known(doc: string): KnownKeys | null
  remember(doc: string, keys: KnownKeys): void
}

export class KeysNotTrusted extends Error {
  constructor() {
    super('The sync server does not list a key for this document that BrainSpace can trust, so nothing is sent for it.')
    this.name = 'KeysNotTrusted'
  }
}

const SHARED_MAGIC = text.encode('BSK3')
const POINT_BYTES = 65
const keyAad = (doc: string, id: string): Uint8Array => text.encode(`key|${doc}|${id}`)
const startsWith = (data: Uint8Array, magic: Uint8Array): boolean => data.length > magic.length && magic.every((b, i) => data[i] === b)

/**
 * The key two parties agree on from one's private and the other's public key, bound to what it protects and, as in
 * HPKE, to both public keys: the one made for this wrapping and the recipient's.
 */
async function agreed(privateKey: CryptoKey, publicKey: Uint8Array, aad: Uint8Array, keys: { once: Uint8Array; recipient: Uint8Array }): Promise<CryptoKey> {
  const theirs = await crypto.subtle.importKey('raw', own(publicKey), ECDH, false, [])
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, privateKey, 256)
  const material = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  const info = concat(aad, keys.once, keys.recipient)
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: own(info) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

async function senderMark(mine: KeyPair, theirs: string, way: { sender: string; recipient: string }, content: Uint8Array): Promise<Bytes> {
  const other = await crypto.subtle.importKey('raw', fromBase64(theirs), ECDH, false, [])
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, mine.privateKey, 256)
  const material = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  const info = concat(text.encode('brainspace-key-sender'), fromBase64(way.sender), fromBase64(way.recipient))
  const mac = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info }, material, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', mac, own(content))).slice(0, NONCE_BYTES)
}

const markedContent = (doc: string, id: string, point: Uint8Array, raw: Uint8Array): Bytes => concat(keyAad(doc, id), point, raw)

/**
 * Wraps a document key for another user's public key: `BSK3`, a public key made for this one wrapping, a nonce, and
 * the key encrypted with what that key and the user's agree on. Only the user's private key opens it.
 */
export async function wrapForUser(publicKey: string, doc: string, id: string, raw: Uint8Array, sender: KeyPair | null = null): Promise<Uint8Array> {
  const once = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', once.publicKey))
  const recipient = fromBase64(publicKey)
  const mark = sender ? await senderMark(sender, publicKey, { sender: sender.publicKey, recipient: publicKey }, markedContent(doc, id, point, raw)) : undefined
  const sealed = await encrypt(await agreed(once.privateKey, recipient, keyAad(doc, id), { once: point, recipient }), raw, keyAad(doc, id), mark)
  return concat(SHARED_MAGIC, point, sealed.nonce, sealed.data)
}

const nameAad = (doc: string): Uint8Array => text.encode(`name|${doc}`)

/**
 * Wraps a deck's name for another user's public key, to go with an invitation: only their private key opens it, so
 * the server that passes it on cannot read it. Like a wrapped document key, but bound to the name.
 */
export async function wrapNameForUser(publicKey: string, doc: string, name: string): Promise<Uint8Array> {
  const once = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', once.publicKey))
  const recipient = fromBase64(publicKey)
  const sealed = await encrypt(await agreed(once.privateKey, recipient, nameAad(doc), { once: point, recipient }), text.encode(name), nameAad(doc))
  return concat(SHARED_MAGIC, point, sealed.nonce, sealed.data)
}

/** Encrypts what goes to the target and decrypts what comes from it. */
export class EncryptedCodec implements Codec {
  readonly encryption = 'aes-256-gcm'
  private readonly store: KeyStore
  private readonly vault: Promise<CryptoKey>
  /** The keys of each document, in the order every device sees them: the first one is the one to write with. */
  private readonly keys = new Map<string, DocKey[]>()
  /** When each document's keys were last listed for its images. */
  private readonly listed = new Map<string, number>()

  /** `keyPair` opens the keys of documents that others shared with this user. */
  constructor(
    where: Files | KeyStore,
    vault: Uint8Array,
    private readonly keyPair: KeyPair | null = null,
    private readonly trust: KeyTrust | null = null
  ) {
    this.store = isFiles(where) ? fileKeys(where) : where
    this.vault = aesKey(vault)
  }

  get publicKey(): string | null {
    return this.keyPair?.publicKey ?? null
  }

  private async unwrap(doc: string, id: string, blob: Uint8Array): Promise<{ raw: Bytes; from: KeySource } | null> {
    if (startsWith(blob, KEY_MAGIC)) {
      const nonce = blob.subarray(KEY_MAGIC.length, KEY_MAGIC.length + NONCE_BYTES)
      const raw = await decrypt(await this.vault, nonce, blob.subarray(KEY_MAGIC.length + NONCE_BYTES), keyAad(doc, id))
      return raw && { raw, from: 'self' }
    }
    if (startsWith(blob, SHARED_MAGIC) && this.keyPair && blob.length > SHARED_MAGIC.length + POINT_BYTES + NONCE_BYTES) {
      const point = blob.subarray(SHARED_MAGIC.length, SHARED_MAGIC.length + POINT_BYTES)
      const rest = blob.subarray(SHARED_MAGIC.length + POINT_BYTES)
      try {
        const key = await agreed(this.keyPair.privateKey, point, keyAad(doc, id), { once: point, recipient: fromBase64(this.keyPair.publicKey) })
        const nonce = rest.subarray(0, NONCE_BYTES)
        const raw = await decrypt(key, nonce, rest.subarray(NONCE_BYTES), keyAad(doc, id))
        return raw && { raw, from: (await this.isFromOwner(doc, nonce, markedContent(doc, id, point, raw))) ? 'owner' : 'unproven' }
      } catch {
        return null
      }
    }
    return null
  }

  private async isFromOwner(doc: string, nonce: Uint8Array, content: Uint8Array): Promise<boolean> {
    if (!this.trust || !this.keyPair) return false
    for (const sender of await this.trust.senders(doc)) {
      const mark = await senderMark(this.keyPair, sender, { sender, recipient: this.keyPair.publicKey }, content)
      if (mark.every((byte, i) => byte === nonce[i])) return true
    }
    return false
  }

  wrapFor(publicKey: string, doc: string, id: string, raw: Uint8Array): Promise<Uint8Array> {
    return wrapForUser(publicKey, doc, id, raw, this.keyPair)
  }

  /** The deck's name another user's app wrapped for this one with an invitation, or null when it cannot be opened. */
  async openName(doc: string, blob: Uint8Array): Promise<string | null> {
    if (!this.keyPair || !startsWith(blob, SHARED_MAGIC) || blob.length <= SHARED_MAGIC.length + POINT_BYTES + NONCE_BYTES) return null
    const point = blob.subarray(SHARED_MAGIC.length, SHARED_MAGIC.length + POINT_BYTES)
    const rest = blob.subarray(SHARED_MAGIC.length + POINT_BYTES)
    try {
      const key = await agreed(this.keyPair.privateKey, point, nameAad(doc), { once: point, recipient: fromBase64(this.keyPair.publicKey) })
      const opened = await decrypt(key, rest.subarray(0, NONCE_BYTES), rest.subarray(NONCE_BYTES), nameAad(doc))
      return opened ? new TextDecoder().decode(opened) : null
    } catch {
      return null
    }
  }

  private async load(doc: string, id: string): Promise<DocKey | null> {
    const blob = await this.store.read(doc, id)
    const opened = blob && (await this.unwrap(doc, id, blob))
    if (!opened) return null
    const { raw, from } = opened
    return { id, raw, from, aes: await aesKey(raw), mac: await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) }
  }

  /** The document's keys; reads the target again when `refresh`, or when `need` is not among the known ones. */
  private async docKeys(doc: string, options: { refresh?: boolean; need?: string } = {}): Promise<DocKey[]> {
    const known = this.keys.get(doc)
    if (known && !options.refresh && (!options.need || known.some((k) => k.id === options.need))) return known
    const keys: DocKey[] = []
    const ids = await this.store.list(doc)
    for (const id of ids) {
      const key = known?.find((k) => k.id === id && (!this.trust || k.from !== 'unproven')) ?? (await this.load(doc, id))
      if (key) keys.push(key)
    }
    const trusted = this.trust ? this.trusted(this.trust, doc, keys, ids.length > 0) : keys
    this.keys.set(doc, trusted)
    return trusted
  }

  private trusted(trust: KeyTrust, doc: string, listed: DocKey[], hasAny: boolean): DocKey[] {
    const before = trust.known(doc)
    const seen = new Set(before ? [before.write, ...before.older] : [])
    const rule = trust.unproven(doc)
    const isAlone = !before && listed.every((key) => key.from === 'unproven')
    const mayRead = (key: DocKey): boolean => key.from !== 'unproven' || rule === 'read' || rule === 'adopt' || (rule === 'known' && (seen.has(key.id) || isAlone))
    const keys = listed.filter(mayRead)
    const newest = keys.find((key) => key.from !== 'unproven' && !seen.has(key.id)) ?? keys.find((key) => key.id === before?.write) ?? (before || rule === 'known' ? undefined : keys[0])
    if (!newest) {
      if (keys.length || (hasAny && rule === 'refuse-and-wait')) this.unwritable.add(doc)
      return keys
    }
    this.unwritable.delete(doc)
    const ids = new Set([...seen, ...keys.map((key) => key.id)])
    ids.delete(newest.id)
    const older = [...ids]
    if (before?.write !== newest.id || older.length !== before.older.length) trust.remember(doc, { write: newest.id, older })
    return [newest, ...keys.filter((key) => key !== newest)]
  }

  private readonly unwritable = new Set<string>()
  private readonly read = new Set<string>()

  lacksTrustedKey(doc: string): boolean {
    return this.unwritable.has(doc) && (this.read.has(doc) || !!this.trust?.known(doc) || this.trust?.unproven(doc) === 'refuse-and-wait')
  }

  withoutTrustedKey(): string[] {
    return [...this.unwritable].filter((doc) => this.lacksTrustedKey(doc))
  }

  startWith(doc: string, ids: readonly string[]): void {
    const before = this.trust?.known(doc)
    const [write, ...older] = new Set([...ids, ...(before ? [before.write, ...before.older] : [])])
    this.trust?.remember(doc, { write, older })
  }

  async keepOwnCopies(doc: string): Promise<void> {
    for (const { id, raw } of this.withoutOwnCopy(doc)) await this.store.write(doc, id, await this.wrapForVault(doc, id, raw))
    this.forget(doc)
  }

  lacksOwnCopies(doc: string): boolean {
    return this.withoutOwnCopy(doc).length > 0
  }

  private withoutOwnCopy(doc: string): DocKey[] {
    const known = this.trust?.known(doc)
    return (this.keys.get(doc) ?? []).filter((key) => key.from !== 'self' && (known?.write === key.id || known?.older.includes(key.id)))
  }

  private async wrapForVault(doc: string, id: string, raw: Uint8Array): Promise<Uint8Array> {
    const wrapped = await encrypt(await this.vault, raw, keyAad(doc, id))
    return concat(KEY_MAGIC, wrapped.nonce, wrapped.data)
  }

  /** The key to write with; makes the document's first key when it has none. */
  private readonly making = new Map<string, Promise<DocKey>>()

  private writeKey(doc: string): Promise<DocKey> {
    const started = this.making.get(doc)
    if (started) return started
    const making = this.findOrMakeKey(doc).finally(() => this.making.delete(doc))
    this.making.set(doc, making)
    return making
  }

  private async findOrMakeKey(doc: string): Promise<DocKey> {
    const [first] = await this.docKeys(doc)
    if (this.lacksTrustedKey(doc)) throw new KeysNotTrusted()
    if (first && !this.unwritable.has(doc)) return first
    const id = hex(random(KEY_ID_BYTES))
    await this.store.write(doc, id, await this.wrapForVault(doc, id, random(32)))
    // another device may have made one at the same time: both stay, and all use the first
    const keys = await this.docKeys(doc, { refresh: true })
    if (!keys.length) throw new Error('The document key could not be written to the sync target.')
    return keys[0]
  }

  /** The document's keys as they are, to wrap them for someone it is shared with. */
  async rawKeys(doc: string): Promise<{ id: string; raw: Uint8Array }[]> {
    await this.writeKey(doc)
    return (await this.docKeys(doc, { refresh: true })).map(({ id, raw }) => ({ id, raw }))
  }

  /** A new key for the document, wrapped for this user; the caller stores it, with copies for the other members. */
  async newKey(doc: string): Promise<{ id: string; raw: Uint8Array; wrapped: Uint8Array }> {
    // ids sort by time where the target orders keys by name
    const id = hex(random(KEY_ID_BYTES))
    const raw = random(32)
    return { id, raw, wrapped: await this.wrapForVault(doc, id, raw) }
  }

  async wrapKeys(doc: string, keys: readonly { id: string; raw: Uint8Array }[]): Promise<{ id: string; wrapped: Uint8Array }[]> {
    return Promise.all(keys.map(async ({ id, raw }) => ({ id, wrapped: await this.wrapForVault(doc, id, raw) })))
  }

  /** Reads the document's key list again, so that a key another device added since (e.g. after removing a member) is written with. */
  async reload(doc: string): Promise<void> {
    await this.docKeys(doc, { refresh: true })
  }

  /** Forgets what is known of the document's keys, after they changed on the target. */
  forget(doc: string): void {
    this.keys.delete(doc)
    this.listed.delete(doc)
    this.unwritable.delete(doc)
  }

  private aad(doc: string, kind: BlobKind, place?: string): Uint8Array {
    return text.encode(place === undefined ? `${kind}|${doc}` : `${kind}|${doc}|${place}`)
  }

  async seal(doc: string, kind: BlobKind, data: Uint8Array, place?: string): Promise<Uint8Array> {
    const key = await this.writeKey(doc)
    const sealed = await encrypt(key.aes, data, this.aad(doc, kind, place))
    return concat(place === undefined ? MAGIC : PLACED_MAGIC, fromHex(key.id), sealed.nonce, sealed.data)
  }

  async open(doc: string, kind: BlobKind, blob: Uint8Array, place?: string): Promise<Uint8Array | null> {
    const placed = startsWith(blob, PLACED_MAGIC)
    if (placed && place === undefined) return null
    const head = MAGIC.length + KEY_ID_BYTES + NONCE_BYTES
    if (blob.length <= head || !(placed || startsWith(blob, MAGIC))) return null
    const id = hex(blob.subarray(MAGIC.length, MAGIC.length + KEY_ID_BYTES))
    const key = (await this.docKeys(doc, { need: id })).find((k) => k.id === id)
    if (!key) return null
    const opened = await decrypt(key.aes, blob.subarray(MAGIC.length + KEY_ID_BYTES, head), blob.subarray(head), this.aad(doc, kind, placed ? place : undefined))
    if (opened) this.read.add(doc)
    return opened
  }

  placed(blob: Uint8Array): boolean {
    return startsWith(blob, PLACED_MAGIC)
  }

  /** The names an image may have: under each of the document's keys, the one to write with first. */
  async mediaIds(doc: string, hash: string): Promise<string[]> {
    return this.imageIds(doc, hash, true)
  }

  /** As `mediaIds`; without `create` a document that has no key yet gets none, and has no images either. */
  async imageIds(doc: string, hash: string, create: boolean): Promise<string[]> {
    if (create) await this.writeKey(doc)
    // another device may have added a key since; looking again now and then is enough
    const stale = Date.now() - (this.listed.get(doc) ?? 0) > 30_000
    if (stale) this.listed.set(doc, Date.now())
    const keys = await this.docKeys(doc, { refresh: stale })
    return Promise.all(keys.map(async (key) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', key.mac, text.encode(hash))))))
  }

  /** The ids an image has under the document's keys other than the one to write with: after a rekey re-uploaded it under the new key, the blobs under these can be deleted (feature `media-delete`). */
  async oldImageIds(doc: string, hash: string): Promise<string[]> {
    return (await this.imageIds(doc, hash, false)).slice(1)
  }
}
