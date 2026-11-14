import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { basename, extname, join } from 'node:path'
import { CHAT_FILE_BYTES } from '../shared/chat'
import { removePendingFile, storePendingFile } from './chatFiles'
import { safeMediaName, type MediaStore } from './media'

// Card images are files in the media folder. The window loads them from this small server on 127.0.0.1,
// at http://127.0.0.1:<port>/<token>/<file name>. The token is new on every start, so other programs on the
// computer, and web pages in a browser, cannot guess the addresses.

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp'
}

export interface MediaServer {
  /** Where the files are served, without a trailing slash; see `mediaUrl`. */
  base: string
  close(): Promise<void>
}

/** Drains an oversized body rather than dropping the socket, so the window can read the error. */
async function uploadChatFile(req: IncomingMessage, res: ServerResponse, dir: string): Promise<void> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size <= CHAT_FILE_BYTES.pdf.max) chunks.push(chunk)
    }
    if (size > CHAT_FILE_BYTES.pdf.max) return void res.writeHead(413).end(CHAT_FILE_BYTES.pdf.tooLarge)
    const stored = await storePendingFile(dir, Buffer.concat(chunks))
    res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify(stored))
  } catch (e) {
    res.writeHead(400).end(e instanceof Error ? e.message : 'The file could not be stored.')
  }
}

/** `noteFile` gives where a path in the notes folder is on disk (it throws for a path outside it). */
export function startMediaServer(media: MediaStore, noteFile?: (path: string) => string): Promise<MediaServer> {
  const chatFiles = join(media.dir, 'chat-files')
  const token = randomBytes(18).toString('base64url')
  const server: Server = createServer((req, res) => {
    // readable by the window's own scripts too, e.g. to scale images down for the study sheet
    res.setHeader('Access-Control-Allow-Origin', '*')
    const [, first, ...rest] = (req.url ?? '').split('?')[0].split('/')
    if (first === token && rest[0] === 'chat') {
      if (req.method === 'OPTIONS') return void res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST, DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }).end()
      if (req.method === 'POST' && rest.length === 1) return void uploadChatFile(req, res, chatFiles)
    }
    let file: string | null = null
    try {
      if (first === token && rest.length === 1) file = media.path(decodeURIComponent(rest[0]))
      if (first === token && rest.length === 2 && rest[0] === 'chat') {
        const name = safeMediaName(decodeURIComponent(rest[1]))
        if (name) file = join(chatFiles, name)
      }
      // only the images of the notes folder, never the notes themselves
      if (first === token && rest.length >= 2 && rest[0] === 'notes' && noteFile && TYPES[extname(rest.at(-1)!).toLowerCase()])
        file = noteFile(rest.slice(1).map(decodeURIComponent).join('/'))
    } catch {
      // malformed escape sequence, or a path outside the notes folder
    }
    if (req.method === 'DELETE' && file && rest[0] === 'chat' && rest.length === 2) {
      removePendingFile(chatFiles, basename(file))
      return void res.writeHead(204).end()
    }
    if (req.method !== 'GET' || !file || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600'
    })
    createReadStream(file).pipe(res)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    // port 0: any free port
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') return reject(new Error('the media server has no port'))
      resolve({
        base: `http://127.0.0.1:${address.port}/${token}`,
        close: () => new Promise((done) => server.close(() => done()))
      })
    })
  })
}
