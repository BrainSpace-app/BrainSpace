import { extname } from 'node:path'

/** A card field as plain text for the model: images and formatting dropped, formulas kept as TeX. */
export function plainText(html: string): string {
  return html
    .replace(/<img[^>]*>/gi, ' [image] ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/pre|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
}

/** The name if it is a plain file name inside the media folder, otherwise null. */
export function safeMediaName(name: string): string | null {
  const clean = name.trim()
  if (!clean || clean === '.' || clean === '..' || /[/\\:\0]/.test(clean)) return null
  return clean
}

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

/** The MIME type OpenAI accepts for an image file name, or null. */
export const imageType = (name: string): string | null => IMAGE_TYPES[extname(name).toLowerCase()] ?? null

/** OpenAI takes images up to 20 MB; base64 adds a third. */
export const MAX_IMAGE_BYTES = 15_000_000
export const MAX_IMAGES = 4
