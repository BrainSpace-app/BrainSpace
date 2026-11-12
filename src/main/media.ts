import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeEntities, IMG_SRC, imageRefs } from '../shared/cardHtml'
import { hashedName, imageName, safeMediaName } from '../shared/mediaNames'

export { IMAGE_EXTENSIONS, safeMediaName } from '../shared/mediaNames'

// Card fields reference images like Anki does: <img src="file name.png"> (see IMG_SRC in cardHtml.ts)

export const escapeAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** File names of the images a field refers to. */
export const mediaRefs = imageRefs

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
    return store(clean) ?? store(hashedName(clean, createHash('sha1').update(data).digest('hex')))!
  }

  saveImage(name: string, data: Uint8Array): string {
    return this.save(imageName(name, data.length), data)
  }
}
