import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp']
const MAX_IMAGE_BYTES = 50 * 1024 * 1024

/** The name if it is a plain file name inside the media folder, otherwise null. */
export function safeMediaName(name: string): string | null {
  const clean = name.trim()
  if (!clean || clean === '.' || clean === '..' || /[/\\:\0]/.test(clean)) return null
  return clean
}

// Card fields reference images like Anki does: <img src="file name.png">
const IMG_SRC = /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

const decodeEntities = (s: string): string =>
  s.replace(/&(amp|quot|#39|apos|lt|gt);/g, (_m, e: string) =>
    ({ amp: '&', quot: '"', '#39': "'", apos: "'", lt: '<', gt: '>' })[e]!
  )

export const escapeAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** File names of the images a field refers to. */
export function mediaRefs(html: string): string[] {
  return [...html.matchAll(IMG_SRC)].map((m) => decodeEntities(m[2] ?? m[3] ?? m[4]))
}

/** Point image references at new file names. */
export function renameMediaRefs(html: string, renamed: ReadonlyMap<string, string>): string {
  return html.replace(IMG_SRC, (match, prefix: string, dq?: string, sq?: string, bare?: string) => {
    const to = renamed.get(decodeEntities(dq ?? sq ?? bare ?? ''))
    return to === undefined ? match : `${prefix}"${escapeAttr(to)}"`
  })
}

/** Image files that cards refer to by name, kept next to the database. */
export class MediaStore {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  path(name: string): string | null {
    const clean = safeMediaName(name)
    return clean ? join(this.dir, clean) : null
  }

  /**
   * Stores the file and returns the name to refer to it by. If a different file already has
   * that name, the content hash is added to the name.
   */
  save(name: string, data: Uint8Array): string {
    const clean = safeMediaName(name)
    if (!clean) throw new Error(`Invalid file name: ${name}`)
    const store = (n: string): string | null => {
      const file = join(this.dir, n)
      if (!existsSync(file)) {
        writeFileSync(file, data)
        return n
      }
      return readFileSync(file).equals(data) ? n : null
    }
    const ext = extname(clean)
    const hash = createHash('sha1').update(data).digest('hex').slice(0, 8)
    return store(clean) ?? store(`${clean.slice(0, clean.length - ext.length)}-${hash}${ext}`)!
  }

  saveImage(name: string, data: Uint8Array): string {
    const ext = extname(name).slice(1).toLowerCase()
    if (!IMAGE_EXTENSIONS.includes(ext)) throw new Error(`Unsupported image type: .${ext}`)
    if (data.length > MAX_IMAGE_BYTES) throw new Error('Image is too large (maximum 50 MB).')
    return this.save(name.replace(/^.*[/\\]/, ''), data)
  }
}
