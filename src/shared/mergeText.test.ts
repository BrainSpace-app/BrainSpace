import { describe, expect, it } from 'vitest'
import { conflictName, diffLines, mergeText, splitLines } from './mergeText'

const apply = (a: string, b: string): string => {
  const lines = splitLines(a)
  for (const hunk of diffLines(lines, splitLines(b)).reverse()) lines.splice(hunk.from, hunk.to - hunk.from, ...hunk.lines)
  return lines.join('')
}

describe('merging notes', () => {
  it('turns one text into the other, whatever they are', () => {
    let seed = 7
    const random = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
    const text = (): string => Array.from({ length: random(12) }, () => 'abcd'[random(4)]).join('\n') + (random(2) ? '\n' : '')
    for (let i = 0; i < 2000; i++) {
      const [a, b] = [text(), text()]
      expect(apply(a, b)).toBe(b)
    }
  })

  it('keeps changes to different passages', () => {
    expect(mergeText('one\ntwo\nthree\nfour\n', 'ONE\ntwo\nthree\nfour\n', 'one\ntwo\nthree\nFOUR\nfive\n')).toBe('ONE\ntwo\nthree\nFOUR\nfive\n')
  })

  it('keeps what both added at the end', () => {
    expect(mergeText('list', 'list\nmine', 'list\ntheirs')).toBe('list\ntheirs\nmine')
    expect(mergeText('list\n', 'list\nmine\n', 'list\ntheirs\n')).toBe('list\ntheirs\nmine\n')
  })

  it('takes the same change once', () => {
    expect(mergeText('a\nb\nc', 'a\nB\nc', 'a\nB\nc\nd')).toBe('a\nB\nc\nd')
  })

  it('does not merge two changes of one passage', () => {
    expect(mergeText('a\nb\nc', 'a\nmine\nc', 'a\ntheirs\nc')).toBeNull()
    expect(mergeText('a\nb\nc', 'a\nc', 'a\ntheirs\nc')).toBeNull()
  })

  it('ignores how lines end, and keeps one kind of line end', () => {
    expect(mergeText('a\r\nb\r\n', 'A\nb\n', 'a\r\nb\r\nc\r\n')).toBe('A\nb\nc\n')
    expect(mergeText('a\nb\n', 'A\r\nb\r\n', 'a\nb\nc\n')).toBe('A\r\nb\r\nc\r\n')
    expect(mergeText('a\r\nb\r\n', 'a\nb\n', 'a\r\nB\r\n')).toBe('a\r\nB\r\n')
  })

  it('names the other version after the note', () => {
    expect(conflictName('Intro.md', 0, () => false)).toBe('Intro (conflict 1970-01-01).md')
    expect(conflictName('Intro.md', 0, (name) => name === 'Intro (conflict 1970-01-01).md')).toBe('Intro (conflict 1970-01-01 2).md')
  })
})
