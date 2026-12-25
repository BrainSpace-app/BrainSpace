import { imageRefs } from './cardHtml'
import { plainText } from './cardTypes'

export function frontKey(front: string): string {
  return [plainText(front).replace(/\s+/g, ' ').toLowerCase(), ...imageRefs(front)].filter(Boolean).join('\n')
}
