import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { heicConverter, heicToJpeg, isHeic } from '../heic'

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

test('converts with sips on macOS', () => {
  const converter = heicConverter('darwin', {}, () => false)
  expect(converter?.file).toBe('/usr/bin/sips')
  expect(converter?.args('in.heic', 'out.jpg')).toEqual(['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', 'in.heic', '--out', 'out.jpg'])
})

test('converts with heif-convert on Linux, else ImageMagick from the PATH', () => {
  const env = { PATH: '/usr/local/bin:/usr/bin' }
  const installed = (files: string[]) => (file: string) => files.includes(file)

  const heifConvert = heicConverter('linux', env, installed(['/usr/bin/heif-convert', '/usr/bin/magick']))
  expect(heifConvert?.file).toBe('/usr/bin/heif-convert')
  expect(heifConvert?.args('in.heic', 'out.jpg')).toEqual(['-q', '90', 'in.heic', 'out.jpg'])

  const magick = heicConverter('linux', env, installed(['/usr/bin/magick', '/usr/local/bin/convert']))
  expect(magick?.file).toBe('/usr/bin/magick')
  expect(magick?.args('in.heic', 'out.jpg')).toEqual(['in.heic', '-quality', '90', 'out.jpg'])

  expect(heicConverter('linux', env, installed(['/usr/bin/convert']))?.file).toBe('/usr/bin/convert')
  expect(heicConverter('linux', env, installed([]))).toBeNull()
})

test('has no converter on Windows', () => {
  expect(heicConverter('win32', { PATH: 'C:\\Windows' }, () => true)).toBeNull()
})

test.runIf(process.platform === 'linux')('asks for a converter on Linux when there is none', async () => {
  const path = process.env.PATH
  process.env.PATH = '/nonexistent'
  try {
    await expect(heicToJpeg('IMG_0001.HEIC', new Uint8Array())).rejects.toThrow(
      'Install libheif-examples (heif-convert) or ImageMagick to add HEIC images.'
    )
  } finally {
    process.env.PATH = path
  }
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
