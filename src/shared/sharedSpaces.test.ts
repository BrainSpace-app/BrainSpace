import { expect, it } from 'vitest'
import { findJoinLink, joinLinkOf, isPrivatePath, readSharedSpaces, sharedSpaceOf, sharedWith } from './sharedSpaces'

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

it('finds a whole join link in a message, and nothing in an incomplete one', () => {
  const link = `https://sync.example.org/base/join/${'1f'.repeat(16)}#${'k3Y'.repeat(14)}A`
  expect(findJoinLink(`Join my space.\n${link}\n1. Install`)).toBe(link)
  expect(findJoinLink(`(${link}).`)).toBe(link)
  for (const wrong of ['', link.slice(0, -1), `${link}x`, link.split('#')[0], 'https://sync.example.org/join/1f#k3y']) expect(findJoinLink(wrong)).toBeNull()
})

it('takes the join link out of the address a web page opens the app with', () => {
  const link = `https://sync.example.org/join/${'1f'.repeat(16)}#${'k3'.repeat(21)}y`
  const address = `brainspace://join?link=${encodeURIComponent(link)}`
  expect(joinLinkOf(address)).toBe(link)
  for (const wrong of ['', link, address.replace('join?', 'open?'), 'brainspace://join', `brainspace://join?link=${encodeURIComponent(`see ${link}`)}`, `https://join?link=${encodeURIComponent(link)}`]) expect(joinLinkOf(wrong)).toBeNull()
})
