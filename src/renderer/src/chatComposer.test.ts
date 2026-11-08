import { describe, expect, it } from 'vitest'
import type { ChatImage, ChatPdf } from '../../shared/chat'
import { appendAttachments, mentionAt, removeMention } from './chatComposer'

describe('chat references', () => {
  it('finds the mention at the caret without treating email or other words as references', () => {
    expect(mentionAt('Explain @Bio please', 12)).toEqual({ start: 8, end: 12, query: 'Bio' })
    expect(mentionAt('@', 1)?.query).toBe('')
    expect(mentionAt('Email me@example.com', 20)).toBeNull()
    expect(mentionAt('Ask @Bio later', 14)).toBeNull()
    expect(mentionAt('First line\n@Cell', 16)?.query).toBe('Cell')
  })
  it('replaces the active query and preserves the rest of the draft and caret', () => {
    const text = 'Compare @Bio with chemistry'
    const next = removeMention(text, mentionAt(text, 12)!)
    expect(next.text).toBe('Compare with chemistry')
    expect(next.text.slice(0, next.caret)).toBe('Compare ')
  })
  it('deduplicates by kind and stable id, allowing cards and decks with the same id', () => {
    expect(appendAttachments([{ kind: 'deck', id: 1, title: 'Biology' }], [
      { kind: 'deck', id: 1, title: 'Renamed' }, { kind: 'card', id: 1, title: 'Cells' }
    ])).toHaveLength(2)
  })
})

const image = (id: string, size = 100): ChatImage => ({ kind: 'image', id, title: id, size, mediaType: 'image/png' })
it('enforces image count and size limits without mutating the draft', () => {
  const current = [image('1')]
  expect(() => appendAttachments(current, [image('2', 5 * 1024 * 1024 + 1)])).toThrow('5 MiB')
  expect(current).toHaveLength(1)
  expect(() => appendAttachments(current, Array.from({ length: 5 }, (_, i) => image(String(i + 2))))).toThrow('5 files')
  expect(() => appendAttachments([], Array.from({ length: 5 }, (_, i) => image(String(i), 5 * 1024 * 1024)))).toThrow('20 MiB')
})

it('replaces the whole query even if the caret is in its middle', () => {
  const text = 'Ask @Biology next'
  expect(removeMention(text, mentionAt(text, 7)!).text).toBe('Ask next')
})

it('applies each kind of file its own size limit, and limits PDF pages across a draft', () => {
  const pdf = (id: string, size: number, pages: number): ChatPdf => ({ kind: 'pdf', id, title: id, mediaType: 'application/pdf', size, pages })
  expect(appendAttachments([], [pdf('a', 15 * 1024 * 1024, 1)])).toHaveLength(1)
  expect(() => appendAttachments([], [pdf('a', 20 * 1024 * 1024 + 1, 1)])).toThrow('20 MiB')
  expect(() => appendAttachments([pdf('a', 10, 60)], [pdf('b', 10, 41)])).toThrow('100 PDF pages')
  expect(appendAttachments([pdf('a', 10, 60)], [pdf('b', 10, 40)])).toHaveLength(2)
})
