import { expect, it } from 'vitest'
import { DEFAULT_SHARE, boundaryOf, clampShare, dropInto, paneOf, readSplitLayout, sideAt, snapShare, splitAfterMove } from './splitView'

const slides = { page: 'pdf', path: 'Bio/Slides.pdf' } as const
const notes = { page: 'note', path: 'Bio/Lecture 1.md' } as const
const other = { page: 'note', path: 'Bio/Lecture 2.md' } as const

it('keeps the split share between a quarter and three quarters, snapping to the middle', () => {
  expect(clampShare(0.1)).toBe(0.25)
  expect(clampShare(0.9)).toBe(0.75)
  expect(clampShare(Number.NaN)).toBe(DEFAULT_SHARE)
  expect(snapShare(0.52)).toBe(0.5)
  expect(snapShare(0.6)).toBe(0.6)
})

it('reads a stored layout and falls back on anything else', () => {
  expect(readSplitLayout(JSON.stringify({ share: 0.6, side: 'left' }))).toEqual({ share: 0.6, side: 'left' })
  expect(readSplitLayout(JSON.stringify({ share: 3, side: 'up' }))).toEqual({ share: 0.75, side: 'right' })
  expect(readSplitLayout('not json')).toEqual({ share: DEFAULT_SHARE, side: 'right' })
})

it('opens notes and PDFs dragged from the sidebar, nothing else', () => {
  expect(paneOf({ kind: 'note', path: 'Bio/Lecture 1.md' })).toEqual(notes)
  expect(paneOf({ kind: 'file', path: 'Bio/Slides.PDF' })).toEqual({ page: 'pdf', path: 'Bio/Slides.PDF' })
  expect(paneOf({ kind: 'file', path: 'Bio/Slides.pptx' })).toBeNull()
  expect(paneOf({ kind: 'folder', path: 'Bio' })).toBeNull()
  expect(paneOf({ kind: 'deck', id: 1 })).toBeNull()
})

it('splits the halves at the middle, or at the divider once split', () => {
  expect(sideAt(0.4, boundaryOf(false, { share: 0.3, side: 'right' }))).toBe('left')
  expect(sideAt(0.6, boundaryOf(false, { share: 0.3, side: 'right' }))).toBe('right')
  expect(sideAt(0.6, boundaryOf(true, { share: 0.3, side: 'right' }))).toBe('left')
  expect(sideAt(0.2, boundaryOf(true, { share: 0.3, side: 'left' }))).toBe('left')
})

it('opens a dropped item on that half, replaces the pane, or opens it in the main area', () => {
  expect(dropInto(null, 'right', slides, 'left')).toEqual({ split: slides, side: 'left' })
  expect(dropInto(slides, 'left', notes, 'left')).toEqual({ split: notes, side: 'left' })
  expect(dropInto(slides, 'left', notes, 'right')).toEqual({ main: notes })
})

it('moves the pane to the other side when its own title bar is dropped there', () => {
  expect(dropInto(slides, 'left', slides, 'right')).toEqual({ split: slides, side: 'right' })
})

it('follows a note or PDF when it or its folder moves, and closes once it is trashed', () => {
  expect(splitAfterMove(notes, 'Bio', 'Biology')).toEqual({ page: 'note', path: 'Biology/Lecture 1.md' })
  expect(splitAfterMove(other, 'Chem', 'Chemistry')).toEqual(other)
  expect(splitAfterMove(slides, 'Bio', null)).toBeNull()
})
