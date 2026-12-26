import { afterEach, expect, it, vi } from 'vitest'
import { PdfSupportFiles } from './pdfSupportFiles'

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['a character map', 'UniJIS-UTF16-H.bcmap'],
  ['a substitute font', 'LiberationSans-Regular.ttf'],
  ['the JPEG 2000 decoder', 'openjpeg.wasm'],
  ['the JBIG2 decoder', 'jbig2.wasm']
])('hands pdf.js %s', async (_, filename) => {
  const load = vi.fn((_url: string) => Promise.resolve(new Response(new Uint8Array([1, 2, 3]))))
  vi.stubGlobal('fetch', load)

  await expect(new PdfSupportFiles().fetch({ filename })).resolves.toEqual(new Uint8Array([1, 2, 3]))
  expect(load.mock.calls[0][0]).toContain(filename)
})

it('refuses a file it does not have', async () => {
  await expect(new PdfSupportFiles().fetch({ filename: 'other.bin' })).rejects.toThrow('other.bin')
})
