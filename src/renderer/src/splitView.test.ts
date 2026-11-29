import { expect, it } from 'vitest'
import { DEFAULT_SHARE, clampShare, readSplitLayout, splitAfterMove } from './splitView'

it('keeps the split share between a quarter and three quarters', () => {
  expect(clampShare(0.1)).toBe(0.25)
  expect(clampShare(0.9)).toBe(0.75)
  expect(clampShare(0.4)).toBe(0.4)
  expect(clampShare(Number.NaN)).toBe(DEFAULT_SHARE)
})

it('reads a stored layout and falls back on anything else', () => {
  expect(readSplitLayout(JSON.stringify({ share: 0.6, side: 'left' }))).toEqual({ share: 0.6, side: 'left' })
  expect(readSplitLayout(JSON.stringify({ share: 3, side: 'up' }))).toEqual({ share: 0.75, side: 'right' })
  expect(readSplitLayout('not json')).toEqual({ share: DEFAULT_SHARE, side: 'right' })
  expect(readSplitLayout(null)).toEqual({ share: DEFAULT_SHARE, side: 'right' })
})

it('follows a note or PDF when it or its folder moves', () => {
  expect(splitAfterMove({ page: 'note', path: 'Bio/Lecture 1.md' }, 'Bio', 'Biology')).toEqual({ page: 'note', path: 'Biology/Lecture 1.md' })
  expect(splitAfterMove({ page: 'pdf', path: 'Bio/Slides.pdf' }, 'Bio/Slides.pdf', 'Bio/Week 1.pdf')).toEqual({ page: 'pdf', path: 'Bio/Week 1.pdf' })
  expect(splitAfterMove({ page: 'note', path: 'Chem/A.md' }, 'Bio', 'Biology')).toEqual({ page: 'note', path: 'Chem/A.md' })
})

it('goes back to the picker when what it shows is trashed', () => {
  expect(splitAfterMove({ page: 'note', path: 'Bio/Lecture 1.md' }, 'Bio', null)).toEqual({ page: 'choose' })
  expect(splitAfterMove({ page: 'choose' }, 'Bio', null)).toEqual({ page: 'choose' })
})
