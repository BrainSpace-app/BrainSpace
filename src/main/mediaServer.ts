import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { extname } from 'node:path'
import type { MediaStore } from './media'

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

export function startMediaServer(media: MediaStore): Promise<MediaServer> {
  const token = randomBytes(18).toString('base64url')
  const server: Server = createServer((req, res) => {
    // readable by the window's own scripts too, e.g. to scale images down for the study sheet
    res.setHeader('Access-Control-Allow-Origin', '*')
    const [, first, ...rest] = (req.url ?? '').split('?')[0].split('/')
    let file: string | null = null
    try {
      if (first === token && rest.length === 1) file = media.path(decodeURIComponent(rest[0]))
    } catch {
      // malformed escape sequence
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
