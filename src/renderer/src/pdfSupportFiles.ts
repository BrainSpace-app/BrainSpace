const urls = import.meta.glob<string>(
  [
    '../../../node_modules/pdfjs-dist/cmaps/*.bcmap',
    '../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
    '../../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm'
  ],
  { query: '?url&no-inline', import: 'default', eager: true }
)

const urlByName = new Map(Object.entries(urls).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]))

export class PdfSupportFiles {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = urlByName.get(filename)
    if (!url) throw new Error(`pdf.js asked for an unknown file: ${filename}`)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load ${filename}`)
    return new Uint8Array(await response.arrayBuffer())
  }
}
