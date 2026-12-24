import { expect, it } from 'vitest'
import { isPrivatePath, readSharedSpaces, sharedSpaceOf, sharedWith } from './sharedSpaces'

const mounts = readSharedSpaces({ 's-0123456789ab': 'Uni/Algebra', 'd-0123456789ab': 'Other', 's-00000000': '' })

it('reads only documents of shared spaces that have a folder', () => {
  expect(mounts).toEqual([{ doc: 's-0123456789ab', path: 'Uni/Algebra' }])
  expect(readSharedSpaces('nothing')).toEqual([])
})

it('knows what is in a shared space, and what in it stays with its owner', () => {
  expect(sharedSpaceOf(mounts, 'Uni/Algebra/Week 1')?.doc).toBe('s-0123456789ab')
  expect(sharedSpaceOf(mounts, 'Uni/Algebra 2')).toBeNull()
  expect(isPrivatePath(mounts, 'Uni/Algebra/Private/Notes.md')).toBe(true)
  expect(isPrivatePath(mounts, 'Uni/Algebra/Privately.md')).toBe(false)
  expect(sharedWith(mounts, 'Uni/Algebra/Private')).toBeNull()
  expect(sharedWith(mounts, 'Uni/Algebra')?.path).toBe('Uni/Algebra')
})
