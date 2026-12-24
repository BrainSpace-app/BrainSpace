import { plainText } from './cardTypes'

export function frontKey(front: string): string {
  const images = [...front.matchAll(/<img\b[^>]*?\bsrc="([^"]*)"/gi)].map(([, src]) => src)
  return [plainText(front).replace(/\s+/g, ' ').toLowerCase(), ...images].filter(Boolean).join('\n')
}
