import { isReservedName } from '../shared/notes'
import { refuseCredentials, serverUrl } from './address'
import { sha256 } from './transport'

export interface ParsedLink {
  serverUrl: string
  id: string
  secret: Uint8Array
}

export interface LinkKeys {
  proof: string
  proofHash: string
  key: CryptoKey
}

export interface LinkContent {
  name: string
  keys: { id: string; raw: Uint8Array }[]
  owner?: string
}

export const LINK_DATA_LIMIT = 64 * 1024
const LINK_LENGTH_LIMIT = 2048
const NAME_BYTES = 200
const KEYS_LIMIT = 256
const SECRET_BYTES = 32
const ID_BYTES = 16
const NONCE_BYTES = 12
const TAG_BYTES = 16
const SHARED_DOC = /^s-[0-9a-f-]{8,64}$/
const KEY_ID = /^[0-9a-f]{8,64}$/
const LINK_PATH = /^(.*)\/join\/([0-9a-f]{32})\/?$/
const LINK_SECRET = /^[A-Za-z0-9_-]{43}$/

const text = new TextEncoder()
const own = (data: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(data)
const hex = (data: Uint8Array): string => [...data].map((byte) => byte.toString(16).padStart(2, '0')).join('')

export const toBase64 = (data: Uint8Array): string => {
  let binary = ''
  for (const byte of data) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export const fromBase64 = (value: string): Uint8Array<ArrayBuffer> | null => {
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

const toBase64Url = (data: Uint8Array): string => toBase64(data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64Url = (value: string): Uint8Array | null => fromBase64(value.replace(/-/g, '+').replace(/_/g, '/'))

export const isSharedDoc = (doc: unknown): doc is string => typeof doc === 'string' && SHARED_DOC.test(doc)

export const newLinkId = (): string => hex(crypto.getRandomValues(new Uint8Array(ID_BYTES)))
export const newLinkSecret = (): Uint8Array => crypto.getRandomValues(new Uint8Array(SECRET_BYTES))

export const linkUrl = (link: ParsedLink): string => `${link.serverUrl}/join/${link.id}#${toBase64Url(link.secret)}`

const notALink = (): Error => new Error('This is not a link to a shared space. Copy the whole link, from https:// to its end.')

export function parseLink(value: unknown): ParsedLink {
  if (typeof value !== 'string' || value.length > LINK_LENGTH_LIMIT) throw notALink()
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw notALink()
  }
  refuseCredentials(url)
  const path = LINK_PATH.exec(url.pathname)
  const written = url.hash.slice(1)
  const secret = LINK_SECRET.test(written) ? fromBase64Url(written) : null
  if (!path || url.search || secret?.length !== SECRET_BYTES || toBase64Url(secret) !== written) throw notALink()
  return { serverUrl: serverUrl(`${url.protocol}//${url.host}${path[1]}`), id: path[2], secret }
}

async function derive(secret: Uint8Array, id: string, info: string): Promise<Uint8Array<ArrayBuffer>> {
  const material = await crypto.subtle.importKey('raw', own(secret), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: text.encode(id), info: text.encode(info) }, material, SECRET_BYTES * 8))
}

export async function linkKeys(link: Pick<ParsedLink, 'id' | 'secret'>): Promise<LinkKeys> {
  const proof = toBase64Url(await derive(link.secret, link.id, 'brainspace-link-proof'))
  const raw = await derive(link.secret, link.id, 'brainspace-link-key')
  return { proof, proofHash: await sha256(text.encode(proof)), key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
}

export async function memberProof(docKey: Uint8Array, doc: string, member: { name: string; publicKey: string }): Promise<string> {
  const material = await crypto.subtle.importKey('raw', own(docKey), 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: text.encode(doc), info: text.encode('brainspace-member-proof') }, material, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign'])
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, text.encode(`brainspace-member\n${doc}\n${member.publicKey}\n${member.name}`))))
}

const boundTo = (doc: string, id: string): Uint8Array<ArrayBuffer> => text.encode(`brainspace-link\n${doc}\n${id}`)

export async function sealLink(key: CryptoKey, doc: string, id: string, content: LinkContent): Promise<Uint8Array> {
  const plain = text.encode(JSON.stringify({ name: content.name, keys: content.keys.map((entry) => ({ id: entry.id, key: toBase64(entry.raw) })), ...(content.owner ? { owner: content.owner } : {}) }))
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: boundTo(doc, id) }, key, plain))
  const out = new Uint8Array(NONCE_BYTES + sealed.length)
  out.set(nonce)
  out.set(sealed, NONCE_BYTES)
  return out
}

function readKey(entry: unknown): LinkContent['keys'][number] | null {
  const { id, key } = (typeof entry === 'object' && entry !== null ? entry : {}) as { id?: unknown; key?: unknown }
  if (typeof id !== 'string' || !KEY_ID.test(id) || typeof key !== 'string') return null
  const raw = fromBase64(key)
  return raw?.length === SECRET_BYTES ? { id, raw } : null
}

const POINT_BYTES = 65
const isPublicKey = (value: unknown): value is string => typeof value === 'string' && value.length <= 128 && fromBase64(value)?.length === POINT_BYTES

function readContent(plain: Uint8Array): LinkContent | null {
  let parsed: { name?: unknown; keys?: unknown; owner?: unknown } | null
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)) as typeof parsed
  } catch {
    return null
  }
  if (typeof parsed?.name !== 'string' || !Array.isArray(parsed.keys) || !parsed.keys.length || parsed.keys.length > KEYS_LIMIT) return null
  const keys = parsed.keys.map(readKey)
  return keys.every((key) => key !== null) ? { name: spaceName(parsed.name), keys, ...(isPublicKey(parsed.owner) ? { owner: parsed.owner } : {}) } : null
}

export async function openLink(key: CryptoKey, doc: string, id: string, sealed: Uint8Array): Promise<LinkContent | null> {
  if (sealed.length <= NONCE_BYTES + TAG_BYTES || sealed.length > LINK_DATA_LIMIT) return null
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: own(sealed.subarray(0, NONCE_BYTES)), additionalData: boundTo(doc, id) }, key, own(sealed.subarray(NONCE_BYTES)))
    return readContent(new Uint8Array(plain))
  } catch {
    return null
  }
}

const INVISIBLE = /[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu
const NOT_IN_NAMES = /[/\\:*?"<>|]/g
const ENDS = /^[.\s]+|[.\s]+$/g

function shortened(name: string): string {
  let short = ''
  for (const char of name) {
    if (text.encode(short + char).length > NAME_BYTES) break
    short += char
  }
  return short
}

export function spaceName(name: string | null): string {
  const clean = shortened((name ?? '').slice(0, NAME_BYTES).replace(INVISIBLE, '').replace(NOT_IN_NAMES, '-').replace(ENDS, '')).replace(ENDS, '') || 'Shared space'
  return isReservedName(clean) ? clean.replace(/^[^.]+/, '$&-') : clean
}
