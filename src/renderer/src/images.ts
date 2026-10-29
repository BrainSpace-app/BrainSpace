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

/**
 * Scales a photo down to at most `maxWidth` pixels wide, as JPEG, and turns it upright as its EXIF data
 * says. A 12-megapixel phone photo as a background would otherwise load and decode slowly, in stripes.
 * Small images, GIFs and SVGs stay as they are.
 */
export async function shrinkImage(image: { name: string; data: Uint8Array }, maxWidth: number): Promise<{ name: string; data: Uint8Array }> {
  if (/\.(gif|svg)$/i.test(image.name)) return image
  const bitmap = await createImageBitmap(new Blob([image.data as BlobPart]), { imageOrientation: 'from-image' })
  if (bitmap.width <= maxWidth) return image
  const canvas = new OffscreenCanvas(maxWidth, Math.round((bitmap.height * maxWidth) / bitmap.width))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 })
  return { name: image.name.replace(/\.\w+$/, '') + '.jpg', data: new Uint8Array(await blob.arrayBuffer()) }
}
