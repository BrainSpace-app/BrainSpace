import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, type ReadStream } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { MediaStore } from '../media'
import { PLUGIN_UPLOAD_BYTES, startMediaServer, type PluginRoutes } from '../mediaServer'
import { Notes } from '../notes'
import { PluginManager } from '../pluginManager'
import { copyFixture, turnOnDeveloperMode } from './pluginFixtures'
import { setMediaBase, youTubePlayerUrl } from '../../shared/api'

const opened = vi.hoisted(() => [] as ReadStream[])

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return {
    ...fs,
    createReadStream: (file: string) => {
      if (file.endsWith('gone.png')) fs.rmSync(file, { force: true })
      // a path below a file never opens, unlike chmod 000, which root and Windows ignore
      const stream = fs.createReadStream(file.endsWith('locked.png') ? join(file, 'below') : file)
      if (file.endsWith('replaced.png')) fs.writeFileSync(file, 'short')
      if (file.endsWith('failing.png')) stream.once('data', () => stream.destroy(new Error('EIO')))
      opened.push(stream)
      return stream
    }
  }
})

it('serves card images, refuses path traversal and a wrong token, and no longer serves chat files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const media = new MediaStore(dir)
  mkdirSync(join(dir, 'chat-files'))
  writeFileSync(join(dir, 'image.png'), 'card image')
  writeFileSync(join(dir, 'chat-files', 'image.png'), 'chat image')
  const server = await startMediaServer(media)
  try {
    const image = await fetch(`${server.base}/image.png`)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(image.headers.get('access-control-allow-origin')).toBe('*')
    expect(await image.text()).toBe('card image')
    expect((await fetch(`${server.base}/..%2Fimage.png`)).status).toBe(404)
    expect((await fetch(`${server.base}/chat/image.png`)).status).toBe(404)
    expect((await fetch(`${server.base}/chat-files`)).status).toBe(404)
    expect((await fetch(`${server.base}/chat`, { method: 'POST', body: 'x' })).status).toBe(404)
    expect((await fetch(`${server.base}/image.png`, { method: 'DELETE' })).status).toBe(404)
    expect((await fetch(`${server.base.replace(/[^/]+$/, 'wrong-token')}/image.png`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

const routes = (calls: string[]): PluginRoutes => ({
  upload: (id, body) => {
    calls.push(`upload ${id} ${body.length}`)
    return body.length === 3 ? Promise.reject(new Error('The plug-in does not take that')) : Promise.resolve({ name: 'stored.txt' })
  },
  removeUpload: (id, name) => {
    calls.push(`remove ${id} ${name}`)
    return name === 'bad.txt' ? Promise.reject(new Error('No such file')) : Promise.resolve()
  },
  dataFile: (id, name) => (id === 'p' && name === 'a b.mp3' ? join(dirOf.current, 'a b.mp3') : null)
})
const dirOf = { current: '' }

it('hands uploads to the plug-in and answers with what it says, and its errors as errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const calls: string[] = []
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), undefined, routes(calls))
  try {
    const preflight = await fetch(`${server.base}/plugin/p/upload`, { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST')
    const ok = await fetch(`${server.base}/plugin/p/upload`, { method: 'POST', body: Buffer.alloc(10) })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ name: 'stored.txt' })
    const refused = await fetch(`${server.base}/plugin/p/upload`, { method: 'POST', body: Buffer.alloc(3) })
    expect(refused.status).toBe(400)
    expect(await refused.text()).toBe('The plug-in does not take that')
    const big = await fetch(`${server.base}/plugin/p/upload`, { method: 'POST', body: Buffer.alloc(PLUGIN_UPLOAD_BYTES + 1) })
    expect(big.status).toBe(413)
    expect(calls).toEqual(['upload p 10', 'upload p 3'])
    expect((await fetch(`${server.base}/plugin/p/upload`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('serves and removes the files of a plug-in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  dirOf.current = dir
  writeFileSync(join(dir, 'a b.mp3'), 'sound')
  const calls: string[] = []
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), undefined, routes(calls))
  try {
    const file = await fetch(`${server.base}/plugin/p/files/a%20b.mp3`)
    expect(file.headers.get('content-type')).toBe('audio/mpeg')
    expect(await file.text()).toBe('sound')
    expect((await fetch(`${server.base}/plugin/p/files/none.mp3`)).status).toBe(404)
    expect((await fetch(`${server.base}/plugin/p/files/a%20b.mp3`, { method: 'DELETE' })).status).toBe(204)
    expect((await fetch(`${server.base}/plugin/p/files/bad.txt`, { method: 'DELETE' })).status).toBe(400)
    expect(calls).toEqual(['remove p a b.mp3', 'remove p bad.txt'])
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('has no plug-in routes without plug-ins', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const server = await startMediaServer(new MediaStore(dir))
  try {
    expect((await fetch(`${server.base}/plugin/p/ui/module.js`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('serves what a plug-in manager offers: what its script stores, and not its window module', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  turnOnDeveloperMode(dir)
  const manager = new PluginManager({
    pluginsDir: join(dir, 'plugins'),
    dataDir: dir,
    mediaDir: join(dir, 'media'),
    handlers: () => ({}),
    emit: () => {},
    mcpEndpoint: () => null,
    timing: { checks: { processMs: 3000, coreMs: 20_000, hookMs: 1000 } }
  })
  copyFixture('fake-hooks', join(dir, 'plugins'))
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), undefined, manager)
  try {
    await manager.start()
    expect((await fetch(`${server.base}/plugin/fake-hooks/ui/ui/module.js`)).status).toBe(404)
    const stored = await (await fetch(`${server.base}/plugin/fake-hooks/upload`, { method: 'POST', body: 'hello' })).json() as { name: string }
    expect(await (await fetch(`${server.base}/plugin/fake-hooks/files/${stored.name}`)).text()).toBe('hello')
    expect((await fetch(`${server.base}/plugin/fake-hooks/files/${stored.name}`, { method: 'DELETE' })).status).toBe(204)
    expect((await fetch(`${server.base}/plugin/fake-hooks/files/${stored.name}`)).status).toBe(404)
    await manager.setEnabled('fake-hooks', false)
    expect((await fetch(`${server.base}/plugin/fake-hooks/upload`, { method: 'POST', body: 'x' })).status).toBe(400)
  } finally { manager.stop(); await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('serves the images of the notes folder, and nothing else from it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const notes = join(dir, 'notes')
  mkdirSync(join(notes, 'Neuro', 'attachments'), { recursive: true })
  writeFileSync(join(notes, 'Neuro', 'attachments', 'a b.png'), 'note image')
  writeFileSync(join(notes, 'Neuro', 'Synapses.md'), 'private text')
  writeFileSync(join(dir, 'outside.png'), 'outside')
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), (path) => new Notes(notes).absolute(path))
  try {
    const image = await fetch(`${server.base}/notes/Neuro/attachments/a%20b.png`)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(await image.text()).toBe('note image')
    expect((await fetch(`${server.base}/notes/Neuro/Synapses.md`)).status).toBe(404)
    expect((await fetch(`${server.base}/notes/..%2Foutside.png`)).status).toBe(404)
    expect((await fetch(`${server.base}/notes/%2E%2E/outside.png`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('takes dropped files as a stream into the notes folder, and only with the token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const notes = new Notes(join(dir, 'Notes'))
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), undefined, undefined, (folder, name, body) => notes.saveStream(folder, name, body))
  try {
    const query = new URLSearchParams({ folder: 'Slides', name: 'Week 1.pdf' })
    const sent = await fetch(`${server.base}/notes-upload?${query.toString()}`, { method: 'POST', body: new Blob(['pdf bytes']) })
    expect(await sent.json()).toEqual({ path: 'Slides/Week 1.pdf' })
    expect(readFileSync(join(dir, 'Notes/Slides/Week 1.pdf'), 'utf8')).toBe('pdf bytes')
    const escaping = new URLSearchParams({ folder: '../out', name: 'x.pdf' })
    expect((await fetch(`${server.base}/notes-upload?${escaping.toString()}`, { method: 'POST', body: 'x' })).status).toBe(400)
    expect((await fetch(`${server.base}/notes-upload`, { method: 'GET' })).status).toBe(404)
    expect((await fetch(`${server.base.replace(/[^/]+$/, 'wrong-token')}/notes-upload?${query.toString()}`, { method: 'POST', body: 'x' })).status).toBe(404)
    expect((await fetch(`${server.base}/notes-upload`, { method: 'OPTIONS' })).headers.get('access-control-allow-methods')).toBe('POST')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('serves PDFs from the notes / spaces folder under /pdfs/, and nothing else', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const notes = join(dir, 'notes')
  mkdirSync(join(notes, 'Course'), { recursive: true })
  writeFileSync(join(notes, 'Course', 'Slide 1.pdf'), '%PDF-1.4 slides')
  writeFileSync(join(notes, 'Course', 'secret.md'), 'private')
  writeFileSync(join(dir, 'outside.pdf'), '%PDF-1.4 outside')
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), (path) => new Notes(notes).absolute(path))
  try {
    const pdf = await fetch(`${server.base}/pdfs/Course/Slide%201.pdf`)
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect(await pdf.text()).toBe('%PDF-1.4 slides')
    expect((await fetch(`${server.base}/pdfs/Course/secret.md`)).status).toBe(404)
    expect((await fetch(`${server.base}/pdfs/..%2Foutside.pdf`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('answers 404 for a file it cannot read, and keeps serving', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'locked.png'), 'secret')
  writeFileSync(join(dir, 'open.png'), 'card image')
  const server = await startMediaServer(new MediaStore(dir))
  try {
    expect((await fetch(`${server.base}/locked.png`)).status).toBe(404)
    expect(await (await fetch(`${server.base}/open.png`)).text()).toBe('card image')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('closes the file when the window stops loading it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'big.png'), Buffer.alloc(32 * 1024 * 1024))
  const server = await startMediaServer(new MediaStore(dir))
  try {
    await new Promise<void>((resolve, reject) => {
      const request = get(`${server.base}/big.png`, (res) => {
        res.once('data', () => { res.destroy(); resolve() })
      })
      request.once('error', reject)
    })
    const file = opened.find((stream) => String(stream.path).endsWith('big.png'))!
    await expect.poll(() => file.closed).toBe(true)
    expect(file.readableEnded).toBe(false)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('announces the size of the file it opened, when the file is replaced by a shorter one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'replaced.png'), 'a longer card image')
  const server = await startMediaServer(new MediaStore(dir))
  try {
    const image = await fetch(`${server.base}/replaced.png`, { signal: AbortSignal.timeout(2000) })
    expect(image.headers.get('content-length')).toBe('5')
    expect(await image.text()).toBe('short')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('hands a file the window sends to the importer, and answers with what it made', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const seen: { name: string; into: string; body: string }[] = []
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), undefined, undefined, undefined, async (name, into, body) => {
    const chunks: Buffer[] = []
    for await (const chunk of body) chunks.push(chunk as Buffer)
    seen.push({ name, into, body: Buffer.concat(chunks).toString('utf8') })
    return { kind: 'deck', name }
  })
  try {
    const query = new URLSearchParams({ name: 'x.bsdeck', into: 'Italian' }).toString()
    const sent = await fetch(`${server.base}/import-upload?${query}`, { method: 'POST', body: new Blob(['deck bytes']) })
    expect(await sent.json()).toEqual({ kind: 'deck', name: 'x.bsdeck' })
    expect(seen).toEqual([{ name: 'x.bsdeck', into: 'Italian', body: 'deck bytes' }])
    expect((await fetch(`${server.base}/import-upload`, { method: 'GET' })).status).toBe(404)
    expect((await fetch(`${server.base.replace(/[^/]+$/, 'wrong-token')}/import-upload?${query}`, { method: 'POST', body: 'x' })).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

/** The URL the window gives the player iframe, when the media server's base is `base`. */
const playerUrl = (base: string): string => {
  setMediaBase(base)
  return youTubePlayerUrl({ id: 'dQw4w9WgXcQ', start: 90 })
}

it('serves a page that plays a YouTube video, and nothing for anything else', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const server = await startMediaServer(new MediaStore(dir))
  try {
    const player = await fetch(`${server.base}/player/youtube/dQw4w9WgXcQ?start=90`)
    expect(player.status).toBe(200)
    expect(player.headers.get('content-type')).toContain('text/html')
    expect(player.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    const policy = player.headers.get('content-security-policy')
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain('frame-src https://www.youtube-nocookie.com;')
    expect(await player.text()).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90"')
    for (const wrong of ['player/youtube/%22%3E%3Cscript%3E', 'player/youtube/dQw4w9WgXcQ?start=%22%3E', 'player/youtube/short', 'player/other/dQw4w9WgXcQ', 'player/youtube'])
      expect((await fetch(`${server.base}/${wrong}`)).status).toBe(404)
    // the window loads the player from the host name `localhost` (YouTube refuses an IP address as embedder for some videos)
    const viaLocalhost = await fetch(playerUrl(server.base))
    expect(new URL(viaLocalhost.url).hostname).toBe('localhost')
    expect(viaLocalhost.status).toBe(200)
    expect((await fetch(`${server.base}/player/youtube/dQw4w9WgXcQ`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`${server.base.replace(/[^/]+$/, 'wrong-token')}/player/youtube/dQw4w9WgXcQ`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

it('answers 404 for a folder and for a file that is not there, and keeps serving', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const notes = join(dir, 'notes')
  mkdirSync(join(notes, 'Slides.pdf'), { recursive: true })
  mkdirSync(join(notes, 'folder.png'))
  mkdirSync(join(dir, 'media', 'folder.png'), { recursive: true })
  writeFileSync(join(dir, 'media', 'open.png'), 'card image')
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), (path) => new Notes(notes).absolute(path))
  try {
    for (const path of ['folder.png', 'missing.png', 'notes/folder.png', 'pdfs/Slides.pdf', 'pdfs/missing.pdf'])
      expect((await fetch(`${server.base}/${path}`)).status, path).toBe(404)
    expect(await (await fetch(`${server.base}/open.png`)).text()).toBe('card image')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('answers 404 for a PDF without read permission, and keeps serving', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'secret.pdf'), '%PDF')
  writeFileSync(join(dir, 'open.pdf'), '%PDF open')
  chmodSync(join(dir, 'secret.pdf'), 0)
  const server = await startMediaServer(new MediaStore(join(dir, 'media')), (path) => new Notes(dir).absolute(path))
  try {
    expect((await fetch(`${server.base}/pdfs/secret.pdf`)).status).toBe(404)
    expect(await (await fetch(`${server.base}/pdfs/open.pdf`)).text()).toBe('%PDF open')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('answers 404 for a file that disappears just before it is opened, and keeps serving', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'gone.png'), 'deleted')
  writeFileSync(join(dir, 'open.png'), 'card image')
  const server = await startMediaServer(new MediaStore(dir))
  try {
    expect((await fetch(`${server.base}/gone.png`)).status).toBe(404)
    expect(await (await fetch(`${server.base}/open.png`)).text()).toBe('card image')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('breaks off the answer when reading fails halfway, and keeps serving', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'failing.png'), Buffer.alloc(4 * 1024 * 1024))
  writeFileSync(join(dir, 'open.png'), 'card image')
  const server = await startMediaServer(new MediaStore(dir))
  try {
    const read = fetch(`${server.base}/failing.png`, { signal: AbortSignal.timeout(2000) }).then((res) => res.arrayBuffer())
    await expect(read).rejects.not.toMatchObject({ name: 'TimeoutError' })
    expect(await (await fetch(`${server.base}/open.png`)).text()).toBe('card image')
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it.each([
  { window: 'the packaged window', url: undefined, own: 'views://mainview', foreign: ['https://example.com', 'http://localhost:5173', 'views://other', 'null'] },
  { window: 'the dev server', url: 'http://localhost:5173/', own: 'http://localhost:5173', foreign: ['https://example.com', 'http://localhost:5174', 'null'] }
])('takes changes only from $window, and lets every page read', async ({ url, own, foreign }) => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  writeFileSync(join(dir, 'image.png'), 'card image')
  const calls: string[] = []
  const save = (): Promise<string> => { calls.push('note'); return Promise.resolve('a.pdf') }
  const importFile = (): Promise<string> => { calls.push('import'); return Promise.resolve('deck') }
  const server = await startMediaServer(new MediaStore(dir), undefined, routes(calls), save, importFile, url)
  const changes = [
    { path: 'notes-upload?folder=&name=a.pdf', method: 'POST', body: 'x' },
    { path: 'import-upload?name=a.bsdeck&into=', method: 'POST', body: 'x' },
    { path: 'plugin/p/upload', method: 'POST', body: 'x' },
    { path: 'plugin/p/files/a.txt', method: 'DELETE' }
  ]
  try {
    for (const origin of foreign) {
      for (const { path, ...init } of changes) {
        for (const request of [init, { method: 'OPTIONS' }]) {
          const refused = await fetch(`${server.base}/${path}`, { ...request, headers: { Origin: origin } })
          expect(refused.status, `${origin} ${request.method} ${path}`).toBe(403)
          expect(refused.headers.get('access-control-allow-origin')).toBeNull()
        }
      }
      expect((await fetch(`${server.base}/image.png`, { headers: { Origin: origin } })).headers.get('access-control-allow-origin')).toBe('*')
    }
    expect(calls).toEqual([])
    for (const { path, ...init } of changes) {
      for (const request of [{ method: 'OPTIONS' }, init]) {
        const taken = await fetch(`${server.base}/${path}`, { ...request, headers: { Origin: own } })
        expect(taken.ok, `${request.method} ${path}`).toBe(true)
        expect(taken.headers.get('access-control-allow-origin')).toBe('*')
      }
    }
    expect(calls).toEqual(['note', 'import', 'upload p 1', 'remove p a.txt'])
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})
