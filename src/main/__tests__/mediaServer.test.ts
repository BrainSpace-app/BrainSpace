import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { MediaStore } from '../media'
import { startMediaServer } from '../mediaServer'
import { Notes } from '../notes'

it('serves conversation images separately from card media and refuses path traversal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const media = new MediaStore(dir)
  mkdirSync(join(dir, 'chat-files'))
  writeFileSync(join(dir, 'image.png'), 'card image')
  writeFileSync(join(dir, 'chat-files', 'image.png'), 'chat image')
  const server = await startMediaServer(media)
  try {
    expect(await (await fetch(`${server.base}/image.png`)).text()).toBe('card image')
    const image = await fetch(`${server.base}/chat/image.png`)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(await image.text()).toBe('chat image')
    expect((await fetch(`${server.base}/chat/..%2Fimage.png`)).status).toBe(404)
    expect((await fetch(`${server.base}/chat/%2Fetc%2Fpasswd`)).status).toBe(404)
    expect((await fetch(`${server.base}/chat/https%3A%2F%2Fexample.com`)).status).toBe(404)
    expect((await fetch(`${server.base.replace(/[^/]+$/, 'wrong-token')}/chat/image.png`)).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('takes chat image uploads, serves them for the draft preview, and discards them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const server = await startMediaServer(new MediaStore(dir))
  const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
  try {
    const preflight = await fetch(`${server.base}/chat`, { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-methods')).toBe('POST, DELETE')

    const res = await fetch(`${server.base}/chat`, { method: 'POST', body: PNG, headers: { 'Content-Type': 'image/jpeg' } })
    expect(res.status).toBe(201)
    const stored = await res.json() as { id: string; mediaType: string; size: number }
    expect(stored).toMatchObject({ mediaType: 'image/png', size: 8 })
    expect(Buffer.from(await (await fetch(`${server.base}/chat/${stored.id}`)).arrayBuffer())).toEqual(PNG)

    expect((await fetch(`${server.base}/chat/${stored.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await fetch(`${server.base}/chat/${stored.id}`)).status).toBe(404)

    const svg = await fetch(`${server.base}/chat`, { method: 'POST', body: '<svg/>' })
    expect(svg.status).toBe(400)
    expect(await svg.text()).toContain('unsupported')
    const bigImage = await fetch(`${server.base}/chat`, { method: 'POST', body: Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]) })
    expect(bigImage.status).toBe(400)
    expect(await bigImage.text()).toContain('5 MiB')
    const big = await fetch(`${server.base}/chat`, { method: 'POST', body: Buffer.alloc(20 * 1024 * 1024 + 1) })
    expect(big.status).toBe(413)
    expect((await fetch(`${server.base.replace(/[^/]+$/, 'wrong-token')}/chat`, { method: 'POST', body: PNG })).status).toBe(404)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('cannot delete a saved conversation image or card media through the discard route', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-server-'))
  const name = `chat-1-${'0'.repeat(36)}.png`
  mkdirSync(join(dir, 'chat-files'))
  writeFileSync(join(dir, 'chat-files', name), 'saved')
  writeFileSync(join(dir, 'card.png'), 'card')
  const server = await startMediaServer(new MediaStore(dir))
  try {
    await fetch(`${server.base}/chat/${name}`, { method: 'DELETE' })
    expect((await fetch(`${server.base}/chat/${name}`)).status).toBe(200)
    expect((await fetch(`${server.base}/card.png`, { method: 'DELETE' })).status).toBe(404)
    expect((await fetch(`${server.base}/card.png`)).status).toBe(200)
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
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
  } finally { await server.close(); rmSync(dir, { recursive: true, force: true }) }
})
