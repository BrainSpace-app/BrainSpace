import { wordlist } from '@scure/bip39/wordlists/english.js'

/** How many words a suggested sync password has: 11 bits each, 66 in all. */
const WORDS = 6

/** A sync password of random words, easier to note and type than random characters. */
export function suggestPassphrase(): string {
  // 2048 words divide 2^16 evenly, so taking the low 11 bits picks every word as often as the others
  return [...crypto.getRandomValues(new Uint16Array(WORDS))].map((n) => wordlist[n & 2047]).join('-')
}
