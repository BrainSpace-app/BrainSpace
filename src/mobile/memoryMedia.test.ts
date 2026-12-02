import { describe, expect, it } from 'vitest'
import { MemoryMedia } from './memoryMedia'

const bytes = (...b: number[]): Uint8Array => new Uint8Array(b)

describe('the media folder in the database worker', () => {
  it('reads loaded and saved files, and asks for the others', () => {
    const media = new MemoryMedia(new Map([['a.png', 2], ['b.png', 2]]), new Map([['a.png', bytes(1, 2)]]))
    expect(media.read('a.png')).toEqual(bytes(1, 2))
    expect(media.read('b.png')).toBeNull()
    expect(media.read('missing.png')).toBeNull()
    expect(media.read('../x.png')).toBeNull()
    expect([...media.wanted]).toEqual(['b.png'])
    media.save('c.png', bytes(3))
    expect(media.read('c.png')).toEqual(bytes(3))
  })

  it('names saved files as the desktop does', () => {
    const media = new MemoryMedia(new Map([['taken.png', 3], ['same.png', 2]]), new Map([['loaded.png', bytes(9)]]))
    expect(media.save('new.png', bytes(1))).toBe('new.png')
    expect(media.save('new.png', bytes(1))).toBe('new.png')
    expect(media.save('loaded.png', bytes(9))).toBe('loaded.png')
    // a file there that was not loaded may differ, even with the same size: kept, and the new one saved beside it
    expect(media.save('same.png', bytes(5, 6))).toMatch(/^same-[0-9a-f]{8}\.png$/)
    expect(media.save('taken.png', bytes(1))).toMatch(/^taken-[0-9a-f]{8}\.png$/)
    expect(media.save('loaded.png', bytes(8))).toMatch(/^loaded-[0-9a-f]{8}\.png$/)
    expect(() => media.save('a/b.png', bytes(1))).toThrow('Invalid file name')
    expect([...media.written.keys()]).toEqual(['new.png', expect.stringMatching(/^same-/), expect.stringMatching(/^taken-/), expect.stringMatching(/^loaded-/)])
  })

  it('compares with the files loaded for a batch', () => {
    const media = new MemoryMedia(new Map([['a.png', 2], ['b.png', 2]]))
    expect(media.unloaded(['a.png', 'b.png', 'new.png', 'a.png'])).toEqual(['a.png', 'b.png'])
    media.load(new Map([['a.png', bytes(1, 2)], ['b.png', bytes(3, 4)]]))
    expect(media.unloaded(['a.png'])).toEqual([])
    expect(media.save('a.png', bytes(1, 2))).toBe('a.png')
    expect(media.save('b.png', bytes(5, 6))).toMatch(/^b-[0-9a-f]{8}\.png$/)
    // the next batch: the files before are let go
    media.load(new Map())
    expect(media.unloaded(['a.png'])).toEqual(['a.png'])
  })

  it('hands the saved files over once', () => {
    const media = new MemoryMedia(new Map())
    media.saveImage('photo.jpg', bytes(1, 2))
    expect(media.takeWritten()).toEqual(new Map([['photo.jpg', bytes(1, 2)]]))
    expect(media.written.size).toBe(0)
    // now in the folder: a different file of that name gets another name
    expect(media.save('photo.jpg', bytes(3))).toMatch(/^photo-/)
  })
})
