import { describe, expect, it } from 'vitest'
import { deckLook, emojiHue, hueOfPixels } from './deckLook'

const pixels = (...colors: [number, number, number, number][]): number[] => colors.flat()

describe('hueOfPixels', () => {
  it('finds the prevailing hue of the colorful pixels', () => {
    expect(hueOfPixels(pixels([255, 0, 0, 255], [255, 0, 0, 255]))).toBeCloseTo(0)
    expect(hueOfPixels(pixels([0, 0, 255, 255], [0, 0, 200, 255], [255, 255, 255, 255]))).toBeCloseTo(240)
    // mostly green, a little red
    const hue = hueOfPixels(pixels([0, 200, 0, 255], [0, 200, 0, 255], [0, 200, 0, 255], [200, 0, 0, 255]))!
    expect(hue).toBeGreaterThan(90)
    expect(hue).toBeLessThan(120)
  })

  it('gives no hue for grey, nearly grey or transparent pixels', () => {
    expect(hueOfPixels(pixels([128, 128, 128, 255], [30, 30, 30, 255]))).toBeNull()
    expect(hueOfPixels(pixels([131, 126, 126, 255], [128, 128, 128, 255]))).toBeNull()
    expect(hueOfPixels(pixels([255, 0, 0, 0]))).toBeNull()
    expect(hueOfPixels([])).toBeNull()
  })

  it('reads no hue without a canvas to draw the icon on', () => {
    expect(emojiHue('🔭')).toBeNull()
  })
})

describe('deckLook', () => {
  // 1 › 2 › 3, 1 › 4, and 5 on its own; 1 has a red icon, 5 a grey one
  const decks = [
    { id: 1, parentId: null, icon: 'red' },
    { id: 2, parentId: 1, icon: null },
    { id: 3, parentId: 2, icon: null },
    { id: 4, parentId: 1, icon: 'blue' },
    { id: 5, parentId: null, icon: 'grey' },
    { id: 6, parentId: null, icon: null }
  ]
  const iconHue = (icon: string): number | null => ({ red: 0, blue: 240 })[icon] ?? null

  it('takes a deck\'s hue from its icon, else from its nearest parent\'s, else spreads it among its siblings', () => {
    const look = deckLook(decks, null, iconHue)
    expect(look.hue(1)).toBe(0)
    expect(look.hue(3)).toBe(0)
    expect(look.hue(4)).toBe(240)
    const [grey, plain] = [look.hue(5), look.hue(6)]
    expect(grey).not.toBe(plain)
    expect(Math.abs(((grey - plain + 540) % 360) - 180)).toBeGreaterThan(60)
    expect(deckLook(decks, null, iconHue).hue(6)).toBe(plain)
    // a faint tint is enough
    expect(hueOfPixels(pixels([120, 100, 90, 255], [128, 128, 128, 255]))).toBeCloseTo(20)
  })

  it('spreads many sibling decks without icons around the circle, the same each time', () => {
    const many = [{ id: 1, parentId: null, icon: null }, ...Array.from({ length: 8 }, (_, i) => ({ id: 10 + 3 * i, parentId: 1, icon: null }))]
    const look = deckLook(many, 1, iconHue)
    const hues = many.slice(1).map((d) => look.hue(d.id)).sort((a, b) => a - b)
    const gaps = hues.map((h, i) => (i ? h - hues[i - 1] : h + 360 - hues[hues.length - 1]))
    expect(Math.min(...gaps)).toBeGreaterThan(15)
    expect(Math.max(...gaps)).toBeLessThan(90)
    expect(deckLook(many, 1, iconHue).hue(13)).toBe(look.hue(13))
  })

  it('tells the deck right under the shown one that a deck lies in', () => {
    const all = deckLook(decks, null, iconHue)
    expect([1, 2, 3, 4, 5].map((id) => all.under(id))).toEqual([1, 1, 1, 1, 5])
    const one = deckLook(decks, 1, iconHue)
    expect([1, 2, 3, 4].map((id) => one.under(id))).toEqual([1, 2, 2, 4])
    expect(deckLook(decks, 3, iconHue).under(3)).toBe(3)
  })
})
