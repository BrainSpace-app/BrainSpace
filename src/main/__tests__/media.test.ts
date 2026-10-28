import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { MediaStore, mediaRefs, renameMediaRefs, safeMediaName } from '../media'

const dirs: string[] = []
const store = (): MediaStore => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-media-'))
  dirs.push(dir)
  return new MediaStore(dir)
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

test('finds and renames image references', () => {
  const html = `a <img src="a &amp; b.png"> <IMG class=x src='c.jpg'> <img src=d.gif>`
  expect(mediaRefs(html)).toEqual(['a & b.png', 'c.jpg', 'd.gif'])
  expect(renameMediaRefs(html, new Map([['c.jpg', 'c-1.jpg']]))).toBe(
    `a <img src="a &amp; b.png"> <IMG class=x src="c-1.jpg"> <img src=d.gif>`
  )
})

test('rejects names that leave the media folder', () => {
  expect(safeMediaName('../x.png')).toBeNull()
  expect(safeMediaName('a\\b.png')).toBeNull()
  expect(safeMediaName('http://x/y.png')).toBeNull()
  expect(safeMediaName('..')).toBeNull()
  expect(safeMediaName('ok image.png')).toBe('ok image.png')
})

test('keeps identical files and renames different files with the same name', () => {
  const media = store()
  const one = new Uint8Array([1])
  expect(media.save('x.png', one)).toBe('x.png')
  expect(media.save('x.png', one)).toBe('x.png')
  const other = media.save('x.png', new Uint8Array([2]))
  expect(other).toMatch(/^x-[0-9a-f]{8}\.png$/)
  expect([...readFileSync(media.path(other)!)]).toEqual([2])
})

test('accepts only images', () => {
  const media = store()
  expect(() => media.saveImage('notes.txt', new Uint8Array([1]))).toThrow('Unsupported')
  expect(media.saveImage('C:\\Users\\me\\Pic.JPG', new Uint8Array([1]))).toBe('Pic.JPG')
})
