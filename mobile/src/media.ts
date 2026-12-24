import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { hashedName, imageName, safeMediaName } from '../../src/shared/mediaNames'

// The mobile app's card images: files in the app's own data folder (media/), with the desktop's naming rules
// (shared/mediaNames.ts). The window shows them from the folder's Capacitor URL (`mediaBase`), so `mediaUrl(name)`
// stays a plain string. Capacitor's plugins only run on the window's thread, not in the database worker.

const FOLDER = 'media'

export function toBase64(data: Uint8Array): string {
  let binary = ''
  // in parts: String.fromCharCode takes only so many arguments
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(binary)
}

async function sha1(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', data as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The file's content as base64, or null when there is no such file. */
async function readFile(path: string): Promise<string | null> {
  try {
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data })
    return typeof data === 'string' ? data : toBase64(new Uint8Array(await data.arrayBuffer()))
  } catch {
    return null
  }
}

/** The URL the window loads the images from; creates the folder on first use. */
export async function mediaBase(): Promise<string> {
  try {
    await Filesystem.mkdir({ path: FOLDER, directory: Directory.Data, recursive: true })
  } catch {
    // it exists
  }
  const { uri } = await Filesystem.getUri({ path: FOLDER, directory: Directory.Data })
  return Capacitor.convertFileSrc(uri)
}

/**
 * Stores an image added to a card and returns the name to refer to it by. If a different file already has that
 * name, the content hash is added to the name (as on the desktop, main/media.ts).
 */
export async function saveImage(name: string, data: Uint8Array): Promise<string> {
  const clean = safeMediaName(imageName(name, data.length))
  if (!clean) throw new Error(`Invalid file name: ${name}`)
  const content = toBase64(data)
  const store = async (n: string): Promise<string | null> => {
    const path = `${FOLDER}/${n}`
    const existing = await readFile(path)
    if (existing === null) {
      await Filesystem.writeFile({ path, data: content, directory: Directory.Data })
      return n
    }
    return existing === content ? n : null
  }
  return (await store(clean)) ?? (await store(hashedName(clean, await sha1(data))))!
}

/** The files in the media folder, name -> size in bytes, for the database worker (memoryMedia.ts). */
export async function listMedia(): Promise<Map<string, number>> {
  await mediaBase()
  const { files } = await Filesystem.readdir({ path: FOLDER, directory: Directory.Data })
  return new Map(files.filter((f) => f.type === 'file').map((f) => [f.name, f.size]))
}

/** The content of these files; a file that cannot be read is left out. */
export async function readMedia(names: string[]): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>()
  for (const name of names) {
    const clean = safeMediaName(name)
    const content = clean && (await readFile(`${FOLDER}/${clean}`))
    if (content) files.set(clean, fromBase64(content))
  }
  return files
}

/** Writes the files the database worker saved (memoryMedia.ts). */
export async function writeMedia(files: Map<string, Uint8Array>): Promise<void> {
  await mediaBase()
  for (const [name, data] of files) {
    const clean = safeMediaName(name)
    if (!clean) throw new Error(`Invalid file name: ${name}`)
    await Filesystem.writeFile({ path: `${FOLDER}/${clean}`, data: toBase64(data), directory: Directory.Data })
  }
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** A HEIC photo (an iPhone's) as JPEG, decoded by the WebView: iOS reads HEIC, most Android phones do not. */
export async function convertHeic(name: string, data: Uint8Array): Promise<{ name: string; data: Uint8Array }> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([data as BlobPart], { type: 'image/heic' }), { imageOrientation: 'from-image' })
  } catch {
    throw new Error('This device cannot read HEIC photos. Save the photo as JPEG and add it again.')
  }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
  return { name: name.replace(/\.\w+$/, '') + '.jpg', data: new Uint8Array(await blob.arrayBuffer()) }
}
