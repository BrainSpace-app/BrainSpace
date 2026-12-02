import { describe, expect, it } from 'vitest'
import type { FolderOptions } from './api'
import { allocateFolderLimits, cappedCounts, folderRooms, type DeckDemand, type FolderAnswers } from './folderLimits'

const deck = (id: number, folder: string | null, review: number, fresh: number): DeckDemand => ({ id, folder, review, new: fresh })
const taken = (result: ReturnType<typeof allocateFolderLimits>) => [...result.allowed].map(([id, a]) => [id, a.review, a.new])

const allocate = (decks: DeckDemand[], limits: Record<string, FolderOptions>, answered: FolderAnswers[]) => allocateFolderLimits(decks, folderRooms(limits, answered))

describe('allocateFolderLimits', () => {
  it('leaves decks alone that are in no limited folder, or in a folder without limits', () => {
    const decks = [deck(1, null, 5, 5), deck(2, 'Free', 5, 5)]
    expect(taken(allocate(decks, {}, []))).toEqual([[1, 5, 5], [2, 5, 5]])
    expect(taken(allocate(decks, { Free: { newPerDay: null, reviewsPerDay: null } }, []))).toEqual([[1, 5, 5], [2, 5, 5]])
  })

  it('caps new cards and reviews over all decks of a folder, deck by deck in the order given', () => {
    const decks = [deck(1, 'Bio', 4, 4), deck(2, 'Bio', 4, 4)]
    const result = allocate(decks, { Bio: { newPerDay: 5, reviewsPerDay: 6 } }, [])
    expect(taken(result)).toEqual([[1, 4, 0], [2, 2, 0]])
    expect(result.limitedBy).toEqual(['Bio'])
  })

  it('lets new cards use up what the review limit leaves', () => {
    const decks = [deck(1, 'Bio', 1, 10), deck(2, 'Bio', 0, 10)]
    expect(taken(allocate(decks, { Bio: { newPerDay: null, reviewsPerDay: 5 } }, []))).toEqual([[1, 1, 4], [2, 0, 0]])
    expect(taken(allocate(decks, { Bio: { newPerDay: 3, reviewsPerDay: null } }, []))).toEqual([[1, 1, 3], [2, 0, 0]])
  })

  it('takes away what was answered today in the folder, also in decks that are not studied now', () => {
    const decks = [deck(1, 'Bio', 5, 5)]
    const limits = { Bio: { newPerDay: 4, reviewsPerDay: 10 } }
    const answered = [
      { folder: 'Bio', review: 3, new: 1 },
      { folder: 'Bio/Cells', review: 2, new: 1 },
      { folder: 'Chem', review: 9, new: 9 }
    ]
    expect(taken(allocate(decks, limits, answered))).toEqual([[1, 3, 0]])
    const fewer = allocate(decks, { Bio: { newPerDay: 4, reviewsPerDay: 20 } }, answered)
    expect(taken(fewer)).toEqual([[1, 5, 2]])
  })

  it('applies the limits of every folder around a deck, and of nested folders to their own decks', () => {
    const decks = [deck(1, 'School/Bio', 0, 5), deck(2, 'School/Chem', 0, 5)]
    const limits = {
      School: { newPerDay: 6, reviewsPerDay: null },
      'School/Bio': { newPerDay: 2, reviewsPerDay: null }
    }
    const result = allocate(decks, limits, [])
    expect(taken(result)).toEqual([[1, 0, 2], [2, 0, 4]])
    expect(result.limitedBy.sort()).toEqual(['School', 'School/Bio'])
  })

  it('lets a limit of 0 stop a kind of card, and never gives less than nothing', () => {
    const decks = [deck(1, 'Bio', 3, 3)]
    expect(taken(allocate(decks, { Bio: { newPerDay: 0, reviewsPerDay: null } }, []))).toEqual([[1, 3, 0]])
    expect(taken(allocate(decks, { Bio: { newPerDay: null, reviewsPerDay: 2 } }, [{ folder: 'Bio', review: 9, new: 0 }]))).toEqual([[1, 0, 0]])
  })

  it('names no folder when its limit took nothing away', () => {
    expect(allocate([deck(1, 'Bio', 1, 1)], { Bio: { newPerDay: 5, reviewsPerDay: 5 } }, []).limitedBy).toEqual([])
  })
})

describe('folderRooms', () => {
  it('leaves what is left of each limit after the answers in the folder and below it, and none for no limit', () => {
    const rooms = folderRooms(
      { School: { newPerDay: 5, reviewsPerDay: null }, Empty: { newPerDay: null, reviewsPerDay: null }, 'School/Bio': { newPerDay: 1, reviewsPerDay: 10 } },
      [
        { folder: 'School/Bio', new: 2, review: 3 },
        { folder: 'School/Chem', new: 1, review: 0 },
        { folder: 'Other', new: 9, review: 9 }
      ]
    )
    expect(rooms).toEqual({
      School: { new: 2, review: null },
      'School/Bio': { new: 0, review: 5 }
    })
  })
})

describe('cappedCounts', () => {
  const info = (id: number, folderPath: string | null, counts: { new: number; learning: number; review: number }) => ({ id, folderPath, counts })

  it('adds up the decks within the room of their folders, learning cards without a limit', () => {
    const decks = [info(1, 'Bio', { new: 4, learning: 2, review: 3 }), info(2, 'Bio', { new: 4, learning: 1, review: 3 }), info(3, null, { new: 4, learning: 0, review: 3 })]
    expect(cappedCounts(decks, { Bio: { new: 5, review: 5 } })).toEqual({ new: 4, learning: 3, review: 8 })
    expect(cappedCounts(decks, {})).toEqual({ new: 12, learning: 3, review: 9 })
  })
})
