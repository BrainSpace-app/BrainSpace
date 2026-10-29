const isHeic = (name: string): boolean => /\.(heic|heif)$/i.test(name)

/** Image files, including HEIC photos, which the browser gives no image type on some systems. */
export const imagesOf = (files: Iterable<File>): File[] =>
  [...files].filter((f) => f.type.startsWith('image/') || isHeic(f.name))

/** Pasted images have no useful name; give them an extension from their type. */
const fileName = (f: File): string =>
  /\.\w+$/.test(f.name) ? f.name : `image.${f.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png'}`

/** Reads an image file; HEIC photos (e.g. from an iPhone) are converted to JPEG. */
export async function readImage(file: File): Promise<{ name: string; data: Uint8Array }> {
  const image = { name: fileName(file), data: new Uint8Array(await file.arrayBuffer()) }
  return isHeic(image.name) ? window.api.convertHeic(image.name, image.data) : image
}
