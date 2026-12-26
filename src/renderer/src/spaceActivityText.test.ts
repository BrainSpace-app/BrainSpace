import { expect, it } from 'vitest'
import type { ActivityEntry } from '../../shared/spaceActivity'
import { agoLabel, byDay, lastEditParts, plainSentence, sentence, workingLabel } from './spaceActivityText'

const NOW = new Date(2026, 4, 20, 14, 0).getTime()
const MINUTE = 60_000
const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({
  id: 'a', at: NOW, by: 'bob', me: false, action: 'edited', kind: 'note', name: 'Week 1.md', from: null, path: null, deckId: null, count: 1, isNew: false, ...over
})
const say = (over: Partial<ActivityEntry>): string => plainSentence(sentence(entry(over)))

it('says what happened in one short sentence', () => {
  expect(say({})).toBe('bob edited Week 1')
  expect(say({ me: true })).toBe('You edited Week 1')
  expect(say({ kind: 'card', action: 'added', name: 'Rings', count: 12 })).toBe('bob added 12 cards to Rings')
  expect(say({ kind: 'card', action: 'edited', name: 'Rings' })).toBe('bob edited a card in Rings')
  expect(say({ kind: 'card', action: 'deleted', name: 'Rings', count: 3 })).toBe('bob deleted 3 cards from Rings')
  expect(say({ kind: 'folder', action: 'added', name: 'Lectures' })).toBe('bob added the folder Lectures')
  expect(say({ kind: 'page', name: 'Algebra' })).toBe('bob edited the page of Algebra')
  expect(say({ action: 'renamed', from: 'Notes.md' })).toBe('bob renamed Notes to Week 1')
  expect(say({ kind: 'member', action: 'joined', name: 'bob' })).toBe('bob joined')
})

it('groups by day, the newest first', () => {
  const days = byDay([entry({ id: '1' }), entry({ id: '2', at: NOW - 60 * MINUTE }), entry({ id: '3', at: NOW - 24 * 60 * MINUTE }), entry({ id: '4', at: NOW - 96 * 60 * MINUTE * 5 })], NOW)
  expect(days.map((day) => day.entries.length)).toEqual([2, 1, 1])
  expect(days.slice(0, 2).map((day) => day.name)).toEqual(['Today', 'Yesterday'])
  expect(days[2].name).toMatch(/2026/)
})

it('says how long ago the last edit was', () => {
  expect(agoLabel(NOW - 1000, NOW)).toBe('just now')
  expect(agoLabel(NOW - 5 * MINUTE, NOW)).toBe('5 min ago')
  expect(agoLabel(NOW - 180 * MINUTE, NOW)).toBe('3 h ago')
  expect(agoLabel(NOW - 24 * 60 * MINUTE, NOW)).toMatch(/^yesterday, /)
  expect(lastEditParts(entry({ at: NOW - 5 * MINUTE }), NOW).join('')).toBe('Last edited by bob, 5 min ago')
  expect(lastEditParts(entry({ me: true, kind: 'card', action: 'added' }), NOW).join('')).toBe('Last edited by you, just now')
  expect(lastEditParts(entry({ action: 'renamed' }), NOW).join('')).toBe('Renamed by bob, just now')
})

it('names what someone has open, and nothing that is not known here', () => {
  const deckName = (id: number): string | undefined => (id === 1 ? 'Rings' : undefined)
  expect(workingLabel({ name: 'bob', path: 'Algebra/Week 1.md', deckId: null }, deckName)).toBe('Week 1')
  expect(workingLabel({ name: 'bob', path: null, deckId: 1 }, deckName)).toBe('Rings')
  expect(workingLabel({ name: 'bob', path: null, deckId: 2 }, deckName)).toBeNull()
  expect(workingLabel({ name: 'bob', path: null, deckId: null }, deckName)).toBeNull()
})
