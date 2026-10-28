import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { heicToJpeg, isHeic } from '../heic'

// 1x1 red PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64'
)

test('recognises HEIC file names', () => {
  expect(isHeic('IMG_0001.HEIC')).toBe(true)
  expect(isHeic('photo.heif')).toBe(true)
  expect(isHeic('photo.jpg')).toBe(false)
})

test.runIf(process.platform === 'darwin')('converts HEIC to JPEG with sips', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-heic-test-'))
  try {
    writeFileSync(join(dir, 'in.png'), PNG)
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(dir, 'in.png'), '--out', join(dir, 'in.heic')])
    const result = await heicToJpeg('IMG_0001.HEIC', readFileSync(join(dir, 'in.heic')))
    expect(result.name).toBe('IMG_0001.jpg')
    expect([...result.data.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]) // JPEG magic
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
