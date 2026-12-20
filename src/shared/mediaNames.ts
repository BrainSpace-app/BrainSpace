// The rules for card images' file names, shared by the desktop's media folder (main/media.ts) and the mobile app's
// (src/mobile/media.ts).

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp']
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024

/** The name if it is a plain file name inside the media folder, otherwise null. */
export function safeMediaName(name: string): string | null {
  const clean = name.trim()
  if (!clean || clean === '.' || clean === '..' || /[/\\:\0]/.test(clean)) return null
  return clean
}

/** The extension with its dot, e.g. ".png"; '' for none (as Node's `path.extname`). */
export function extensionOf(name: string): string {
  const base = name.replace(/^.*[/\\]/, '')
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot) : ''
}

/** The file name to store an added image under, without folders; throws for other files and too large ones. */
export function imageName(name: string, size: number): string {
  const ext = extensionOf(name).slice(1).toLowerCase()
  if (!IMAGE_EXTENSIONS.includes(ext)) throw new Error(`Unsupported image type: .${ext}`)
  if (size > MAX_IMAGE_BYTES) throw new Error('Image is too large (maximum 50 MB).')
  return name.replace(/^.*[/\\]/, '')
}

/** The name for a different file that wants a taken name: the content hash goes before the extension. */
export function hashedName(name: string, hash: string): string {
  const ext = extensionOf(name)
  return `${name.slice(0, name.length - ext.length)}-${hash.slice(0, 8)}${ext}`
}
