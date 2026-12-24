import { describe, expect, it } from 'vitest'
import { separate } from './separateText'

describe('separate', () => {
  const base = 'head\none\ntail\n'

  it('keeps one of two equal edits', () => {
    expect(separate(base, 'head\ntwo\ntail\n', 'head\ntwo\ntwo\ntail\n')).toEqual({ text: 'head\ntwo\ntail\n', keepsMine: true })
    expect(separate('one', 'two', 'twotwo')).toEqual({ text: 'two', keepsMine: true })
  })

  it('takes one side of two edits of the same line, the same on both devices', () => {
    const both = 'head\nB\nA\ntail\n'
    expect(separate(base, 'head\nB\ntail\n', both)).toEqual({ text: 'head\nA\ntail\n', keepsMine: false })
    expect(separate(base, 'head\nA\ntail\n', both)).toEqual({ text: both, keepsMine: true })
    expect(separate('one', 'B', 'AB')).toEqual({ text: 'A', keepsMine: false })
  })

  it('leaves edits of different lines and added lines as they were merged', () => {
    expect(separate(base, 'HEAD\none\ntail\n', 'HEAD\none\nTAIL\n')).toEqual({ text: 'HEAD\none\nTAIL\n', keepsMine: true })
    expect(separate('one', 'one\nmine', 'one\ntheirs\nmine')).toEqual({ text: 'one\ntheirs\nmine', keepsMine: true })
  })

  it('leaves edits of neighbouring lines as they were merged, on both devices', () => {
    const three = 'one\ntwo\nthree\n'
    for (const mine of ['ONE\nTWO\nthree\n', 'one\ntwo\nTHREE\n']) expect(separate(three, mine, 'ONE\nTWO\nTHREE\n')).toEqual({ text: 'ONE\nTWO\nTHREE\n', keepsMine: true })
    for (const mine of ['B\na\n', 'a\nB\n']) expect(separate('a\na\n', mine, 'B\nB\n')).toEqual({ text: 'B\nB\n', keepsMine: true })
  })

  it('says when an edit is not in the merged text', () => {
    expect(separate(base, 'head\nmine\ntail\n', 'head\ntheirs\ntail\n').keepsMine).toBe(false)
    expect(separate(base, 'head\nmine\ntail\n', base).keepsMine).toBe(false)
  })

  it('keeps a line that was added before the only one', () => {
    expect(separate('one\n', 'zero\none\n', 'zero\none\ntwo\n')).toEqual({ text: 'zero\none\ntwo\n', keepsMine: true })
  })
})
