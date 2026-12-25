import { randomBytes } from 'node:crypto'
import { createReadStream, fstatSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { pipeline, type Readable } from 'node:stream'
import type { MediaStore } from './media'
import { sendYouTubePlayer } from './videoPlayer'

// Card images are files in the media folder. The window loads them from this small server on 127.0.0.1,
// at http://127.0.0.1:<port>/<token>/<file name>. The token is new on every start, so other programs on the
// computer, and web pages in a browser, cannot guess the addresses. Files a plug-in stored are served here too, under
// /plugin/<id>/ (specs/plugins.md); its window module is not, since the window's script-src names no port.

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

const PLUGIN_TYPES: Record<string, string> = {
  ...TYPES,
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.mp4': 'video/mp4'
}

/** The biggest file a plug-in takes in one upload. */
export const PLUGIN_UPLOAD_BYTES = 100 * 1024 * 1024

export const PACKAGED_WINDOW_URL = 'views://mainview/index.html'

/** What the plug-in manager offers the server (an interface, so that the server needs no manager). */
export interface PluginRoutes {
  /** The plug-in's script takes a file; its answer goes back to the window. */
  upload(id: string, body: Uint8Array): Promise<unknown>
  removeUpload(id: string, name: string): Promise<void>
  /** A file in the plug-in's folder of files. */
  dataFile(id: string, name: string): string | null
}

export interface MediaServer {
  /** Where the files are served, without a trailing slash; see `mediaUrl`. */
  base: string
  close(): Promise<void>
}

function originOf(url: string): string {
  const { protocol, host } = new URL(url)
  return `${protocol}//${host}`
}

const fromAnotherPage = (req: IncomingMessage, windowOrigin: string): boolean =>
  req.headers.origin !== undefined && req.headers.origin !== windowOrigin

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The body, or null when it is bigger than the cap; an oversized body is drained so that the window can read the error. */
async function readBody(req: IncomingMessage, cap: number): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size <= cap) chunks.push(chunk)
  }
  return size > cap ? null : Buffer.concat(chunks)
}

async function uploadToPlugin(req: IncomingMessage, res: ServerResponse, plugins: PluginRoutes, id: string): Promise<void> {
  try {
    const body = await readBody(req, PLUGIN_UPLOAD_BYTES)
    if (!body) return void res.writeHead(413).end('The file is larger than 100 MB.')
    const answer = await plugins.upload(id, body)
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer ?? null))
  } catch (e) {
    res.writeHead(400).end(errorText(e))
  }
}

/** The headers go out only once the file is open, so that a file that cannot be read is a 404, not a crash. */
function sendFile(res: ServerResponse, file: string | null, types: Record<string, string>, cache: string): void {
  if (file === null) return void res.writeHead(404).end()
  const stream = createReadStream(file)
  stream.once('open', (fd) => {
    const stat = fstatSync(fd)
    if (!stat.isFile()) return void stream.destroy(new Error('not a file'))
    res.writeHead(200, { 'Content-Type': types[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': cache })
    pipeline(stream, res, () => {})
  })
  stream.once('error', () => (res.headersSent ? res.destroy() : res.writeHead(404).end()))
}

/** The plug-in routes after the token: plugin/<id>/upload, plugin/<id>/files/<name>. */
function pluginRoute(req: IncomingMessage, res: ServerResponse, rest: string[], plugins: PluginRoutes | undefined): void {
  if (!plugins) return void res.writeHead(404).end()
  let parts: string[]
  try {
    parts = rest.slice(1).map(decodeURIComponent)
  } catch {
    return void res.writeHead(404).end()
  }
  const [id, kind, ...path] = parts
  if (req.method === 'OPTIONS') {
    return void res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }).end()
  }
  try {
    if (kind === 'upload' && req.method === 'POST' && !path.length) return void uploadToPlugin(req, res, plugins, id)
    if (kind === 'files' && path.length === 1) {
      if (req.method === 'GET') return sendFile(res, plugins.dataFile(id, path[0]), PLUGIN_TYPES, 'private, max-age=3600')
      if (req.method === 'DELETE') {
        return void plugins.removeUpload(id, path[0]).then(
          () => res.writeHead(204).end(),
          (e: unknown) => res.writeHead(400).end(errorText(e))
        )
      }
    }
  } catch (e) {
    return void res.writeHead(400).end(errorText(e))
  }
  res.writeHead(404).end()
}

/** Writes a file the window sends (a dropped one) into a folder of the notes folder; resolves with its path. */
export type NoteUpload = (folder: string, name: string, body: Readable) => Promise<string>

/** Imports a file the window sends (a dropped deck file, space file or Anki package) into a folder; resolves with what it made. */
export type ImportUpload = (name: string, into: string, body: Readable) => Promise<unknown>

/** POST import-upload?name=…&into=…: the file's bytes as the body, imported into the folder `into`; the answer is what it made. */
function importUploaded(req: IncomingMessage, res: ServerResponse, upload: ImportUpload | undefined): void {
  if (req.method === 'OPTIONS') return void res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' }).end()
  if (req.method !== 'POST' || !upload) return void res.writeHead(404).end()
  const query = new URL(req.url ?? '', 'http://127.0.0.1').searchParams
  upload(query.get('name') ?? '', query.get('into') ?? '', req).then(
    (result) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result)),
    (e: unknown) => res.writeHead(400).end(errorText(e))
  )
}

/** POST notes-upload?folder=…&name=…: the file's bytes as the body, streamed to disk, whatever its size. */
function uploadNote(req: IncomingMessage, res: ServerResponse, upload: NoteUpload | undefined): void {
  if (req.method === 'OPTIONS') return void res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' }).end()
  if (req.method !== 'POST' || !upload) return void res.writeHead(404).end()
  const query = new URL(req.url ?? '', 'http://127.0.0.1').searchParams
  upload(query.get('folder') ?? '', query.get('name') ?? '', req).then(
    (path) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ path })),
    (e: unknown) => res.writeHead(400).end(errorText(e))
  )
}

/**
 * `noteFile` gives where a path in the notes folder is on disk (it throws for a path outside it); `noteUpload` takes
 * the files dropped into the window.
 */
export function startMediaServer(media: MediaStore, noteFile?: (path: string) => string, plugins?: PluginRoutes, noteUpload?: NoteUpload, importUpload?: ImportUpload, windowUrl = PACKAGED_WINDOW_URL): Promise<MediaServer> {
  const windowOrigin = originOf(windowUrl)
  const token = randomBytes(18).toString('base64url')
  const server: Server = createServer((req, res) => {
    if (req.method !== 'GET' && fromAnotherPage(req, windowOrigin)) return void res.writeHead(403).end()
    // readable by the window's own scripts too, e.g. to scale images down for the study sheet
    res.setHeader('Access-Control-Allow-Origin', '*')
    const [, first, ...rest] = (req.url ?? '').split('?')[0].split('/')
    if (first === token && rest[0] === 'plugin' && rest.length >= 3) return pluginRoute(req, res, rest, plugins)
    if (first === token && rest.length === 1 && rest[0] === 'notes-upload') return uploadNote(req, res, noteUpload)
    if (first === token && rest.length === 1 && rest[0] === 'import-upload') return importUploaded(req, res, importUpload)
    if (first === token && req.method === 'GET' && rest.length === 3 && rest[0] === 'player' && rest[1] === 'youtube')
      return sendYouTubePlayer(res, rest[2], new URL(req.url ?? '', 'http://127.0.0.1').searchParams)
    let file: string | null = null
    let types = TYPES
    try {
      if (first === token && rest.length === 1) file = media.path(decodeURIComponent(rest[0]))
      // only the images of the notes folder, never the notes themselves
      if (first === token && rest.length >= 2 && rest[0] === 'notes' && noteFile && TYPES[extname(rest.at(-1)!).toLowerCase()])
        file = noteFile(rest.slice(1).map(decodeURIComponent).join('/'))
      // PDFs inside the notes / spaces folder, for the built-in PDF viewer
      if (first === token && rest.length >= 2 && rest[0] === 'pdfs' && noteFile && extname(rest.at(-1)!).toLowerCase() === '.pdf') {
        file = noteFile(rest.slice(1).map(decodeURIComponent).join('/'))
        types = { '.pdf': 'application/pdf' }
      }
    } catch {
      // malformed escape sequence, or a path outside the notes folder
    }
    if (req.method !== 'GET') return void res.writeHead(404).end()
    sendFile(res, file, types, 'private, max-age=3600')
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
