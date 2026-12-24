// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { setMediaBase, type CardRecord, type DeckInfo } from '../../../shared/api'
import { sectionsOf, sheetPage } from './PrintDialog'

vi.mock('dompurify', () => ({ default: { addHook: () => {}, sanitize: (html: string) => html } }))

beforeEach(() => setMediaBase('http://127.0.0.1:4321/secret'))

function page(): { html: string; directive: (name: string) => string[] | undefined } {
  const html = sheetPage(document.createElement('div'), 'Deck')
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]
  const directives = policy.split('; ').map((line) => line.split(' '))
  return { html, directive: (name) => directives.find(([n]) => n === name)?.slice(1) }
}

it('gives the study sheet a policy that allows its own styles, fonts and images only', () => {
  const { html, directive } = page()
  expect(directive('default-src')).toEqual(["'none'"])
  expect(directive('style-src')).toEqual(["'unsafe-inline'"])
  expect(directive('font-src')).toEqual(['data:'])
  expect(directive('img-src')).toEqual(['data:', 'http://127.0.0.1:4321'])
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style>'))
})

it('lets only the script of the print button run', async () => {
  const { html, directive } = page()
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toContain('print()')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scripts[0])))
  expect(directive('script-src')).toEqual([`'sha256-${btoa(String.fromCharCode(...digest))}'`])
  expect(html).not.toMatch(/\son\w+=/)
})

const deck = (id: number, path: string, parentId: number | null = null): DeckInfo =>
  ({ id, name: path.split('::').at(-1)!, path, parentId, depth: path.split('::').length - 1, total: 1 }) as DeckInfo
const card = (id: number, deckId: number): CardRecord => ({ id, deckId, front: `q${id}`, back: 'a' }) as CardRecord

const decks = [deck(1, 'Biology'), deck(2, 'Biology::Cells', 1), deck(3, 'Biology::Cells::Mitosis', 2), deck(4, 'Spanish'), deck(5, 'Other')]
const cards = [card(1, 1), card(2, 3), card(3, 4), card(4, 5)]

const shown = (sections: ReturnType<typeof sectionsOf>) => sections.map((s) => [s.deck.name, s.under.join(' › '), s.cards.map((c) => c.id)])

it('prints a deck with its subdecks, each under where it sits below the deck', () => {
  expect(shown(sectionsOf(decks, { deck: decks[0] }, cards))).toEqual([
    ['Biology', '', [1]],
    ['Mitosis', 'Cells', [2]]
  ])
})

it('prints each deck of a folder with its subdecks, and only those', () => {
  const folder = { path: 'School/Year 1', name: 'Year 1', decks: [decks[0], decks[3]] }
  expect(shown(sectionsOf(decks, { folder }, cards))).toEqual([
    ['Biology', '', [1]],
    ['Mitosis', 'Biology › Cells', [2]],
    ['Spanish', '', [3]]
  ])
})
