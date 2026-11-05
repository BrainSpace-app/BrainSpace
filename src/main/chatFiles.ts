import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { CHAT_FILE_BYTES, CHAT_FILE_LIMIT, CHAT_PDF_PAGES, CHAT_TOTAL_FILE_BYTES, isChatFile, type ChatAttachment, type ChatFile, type ChatImage, type ChatPdf, type StoredChatFile } from '../shared/chat'

/** Inspect the file's bytes, never its extension or renderer-supplied MIME type. The window has already decoded images. */
export function fileType(b: Buffer): ChatFile['mediaType'] {
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (['GIF87a', 'GIF89a'].includes(b.toString('latin1', 0, 6))) return 'image/gif'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf'
  throw new Error('This file is corrupt or unsupported. Use PNG, JPEG, GIF, WebP, or PDF.')
}

/** Refused here because the API would reject the request, and a resumed conversation would resend the same block. */
async function countPdfPages(bytes: Buffer): Promise<number> {
  let pages: number
  let encrypted: boolean
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
    encrypted = pdf.isEncrypted
    pages = pdf.getPageCount()
  } catch {
    throw new Error('This PDF is corrupt or unsupported.')
  }
  if (encrypted) throw new Error('This PDF is password-protected. Remove the password and attach it again.')
  if (!pages) throw new Error('This PDF is corrupt or unsupported.')
  if (pages > CHAT_PDF_PAGES) throw new Error(`This PDF has ${pages} pages. Attach at most ${CHAT_PDF_PAGES} pages.`)
  return pages
}

async function inspect(bytes: Buffer): Promise<Omit<ChatImage, 'id' | 'title'> | Omit<ChatPdf, 'id' | 'title'>> {
  const mediaType = fileType(bytes)
  const limit = CHAT_FILE_BYTES[mediaType === 'application/pdf' ? 'pdf' : 'image']
  if (bytes.length > limit.max) throw new Error(limit.tooLarge)
  return mediaType === 'application/pdf'
    ? { kind: 'pdf', mediaType, size: bytes.length, pages: await countPdfPages(bytes) }
    : { kind: 'image', mediaType, size: bytes.length }
}

const extension = (mediaType: ChatFile['mediaType']): string => mediaType.split('/')[1]

const pending = /^pending-[a-f0-9-]{36}\.(png|jpeg|gif|webp|pdf)$/
const owned = /^chat-\d+-[a-f0-9-]{36}\.(png|jpeg|gif|webp|pdf)$/
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** A draft's upload: it lives on disk under a pending name until `send` copies it into a conversation. */
export async function storePendingFile(dir: string, bytes: Buffer, now = Date.now()): Promise<StoredChatFile> {
  const details = await inspect(bytes)
  mkdirSync(dir, { recursive: true })
  sweepPendingFiles(dir, now)
  const id = `pending-${randomUUID()}.${extension(details.mediaType)}`
  writeFileSync(join(dir, id), bytes, { flag: 'wx' })
  return { id, ...details }
}

/** Only pending uploads, so a request can never remove a file a saved message refers to. */
export function removePendingFile(dir: string, id: string): void {
  if (pending.test(id)) rmSync(join(dir, id), { force: true })
}

/** Drafts live in memory, so uploads from an earlier run or an abandoned draft have nothing left to claim them. */
export function sweepPendingFiles(dir: string, now = Date.now()): void {
  for (const name of readdirSync(dir)) {
    if (pending.test(name) && now - statSync(join(dir, name)).mtimeMs > PENDING_MAX_AGE_MS) rmSync(join(dir, name), { force: true })
  }
}

export async function readPendingFiles(dir: string, attachments: ChatAttachment[]): Promise<{ file: ChatFile; bytes: Buffer }[]> {
  const files = attachments.filter(isChatFile)
  if (files.length > CHAT_FILE_LIMIT) throw new Error(`Attach at most ${CHAT_FILE_LIMIT} files per message.`)
  let total = 0
  const read: { file: ChatFile; bytes: Buffer }[] = []
  for (const claimed of files) {
    const title = String(claimed.title || 'File').slice(0, 200)
    let bytes: Buffer
    try {
      if (!pending.test(claimed.id)) throw new Error('not a pending upload')
      bytes = readFileSync(join(dir, claimed.id))
    } catch {
      throw new Error(`${title} is no longer available. Attach it again.`)
    }
    const details = await inspect(bytes)
    total += bytes.length
    if (total > CHAT_TOTAL_FILE_BYTES) throw new Error('Attachments must total at most 20 MiB per message.')
    const file: ChatFile = { ...details, id: claimed.id, title }
    read.push({ file, bytes })
  }
  return read
}

export function saveChatFile(dir: string, conversation: number, file: ChatFile, bytes: Buffer): ChatFile {
  const id = `chat-${conversation}-${randomUUID()}.${extension(file.mediaType)}`
  writeFileSync(join(dir, id), bytes, { flag: 'wx' })
  return { ...file, id }
}

export function removeChatFiles(dir: string, conversation: number): void {
  for (const name of readdirSync(dir)) if (owned.test(name) && name.startsWith(`chat-${conversation}-`)) rmSync(join(dir, name), { force: true })
}
