import { describe, expect, it } from 'vitest'
import { ALL_WIDTHS, readShownWidths, savedWidth, shownWidth, widthAt, widthForKey, type ResizeFrame } from './spaceWidths'

const frame = (column: number, windowRight = 2000): ResizeFrame => ({ gridLeft: 100, gridRight: 1084, gap: 16, moduleLeft: 100 + column * 250, windowRight })

describe('widthAt', () => {
  it('snaps to the nearest column edge', () => {
    expect([334, 450, 465, 584, 834, 1084, 5000].map((x) => widthAt(x, frame(0), ALL_WIDTHS))).toEqual([1, 1, 2, 2, 3, 4, 4])
    expect(widthAt(-500, frame(0), ALL_WIDTHS)).toBe(1)
  })

  it('counts from where the widget starts', () => {
    expect(widthAt(584, frame(1), ALL_WIDTHS)).toBe(1)
    expect(widthAt(1084, frame(1), ALL_WIDTHS)).toBe(3)
  })

  it('reaches every width from the last column within the room beside the grid', () => {
    const last = frame(3, 1114)
    expect([1084, 1094, 1104, 1114].map((x) => widthAt(x, last, ALL_WIDTHS))).toEqual([1, 2, 3, 4])
  })

  it('keeps the smallest width when there is no room beside the grid', () => {
    expect(widthAt(1084, frame(3, 1084), ALL_WIDTHS)).toBe(1)
  })

  it('offers only the widths a narrower page shows', () => {
    expect([100, 334, 700, 850, 1084].map((x) => widthAt(x, frame(0), [2, 4]))).toEqual([2, 2, 2, 4, 4])
    expect(widthAt(100, frame(0), [4])).toBe(4)
  })
})

describe('widths in a narrower page', () => {
  it('shows a width as the next one there is', () => {
    expect(ALL_WIDTHS.map((w) => shownWidth(w, [2, 4]))).toEqual([2, 2, 4, 4])
    expect(ALL_WIDTHS.map((w) => shownWidth(w, [4]))).toEqual([4, 4, 4, 4])
  })

  it('keeps the stored width when what is shown stays the same', () => {
    expect(savedWidth(1, 2, [2, 4])).toBe(1)
    expect(savedWidth(3, 4, [2, 4])).toBe(3)
    expect(savedWidth(3, 2, [2, 4])).toBe(2)
    expect(savedWidth(1, 4, [2, 4])).toBe(4)
  })

  it('reads the widths from the style sheet, and all of them when it says nothing usable', () => {
    expect(readShownWidths(' 2 4')).toEqual([2, 4])
    expect(readShownWidths('')).toEqual([1, 2, 3, 4])
    expect(readShownWidths('9 x')).toEqual([1, 2, 3, 4])
  })
})

describe('widthForKey', () => {
  it('steps with the arrows, jumps with Home and End, and stops at the ends', () => {
    expect(['ArrowLeft', 'ArrowRight', 'Home', 'End'].map((key) => widthForKey(key, 2, ALL_WIDTHS))).toEqual([1, 3, 1, 4])
    expect(widthForKey('ArrowLeft', 1, ALL_WIDTHS)).toBe(1)
    expect(widthForKey('ArrowRight', 4, ALL_WIDTHS)).toBe(4)
    expect(widthForKey('Enter', 2, ALL_WIDTHS)).toBeNull()
  })

  it('steps through the widths shown in a narrower page', () => {
    expect(widthForKey('ArrowRight', 1, [2, 4])).toBe(4)
    expect(widthForKey('ArrowLeft', 1, [2, 4])).toBe(1)
    expect(widthForKey('ArrowLeft', 3, [2, 4])).toBe(2)
  })
})
