import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cardScopeOf, decksInFolder } from '../../shared/searchScope'
import { Store } from '../db'
import { Notes } from '../notes'
import { PdfAnnotations } from '../pdfAnnotations'
import { Service } from '../service'

let dir: string
let store: Store
let service: Service
let notes: Notes
let pdfs: PdfAnnotations

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-space-search-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  notes = new Notes(join(dir, 'Notes'))
  pdfs = new PdfAnnotations(notes)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const deckIn = (folder: string, name: string): number => {
  notes.ensureFolder(folder)
  const { id } = service.createDeck(name)
  service.moveDeckToFolder(id, folder, notes.tree())
  return id
}
const addCard = (deckId: number, front: string) => service.addCard({ deckId, front, back: 'x', tags: '' })
const addNote = (folder: string, name: string, text = ''): string => {
  const path = notes.createNote(folder, name)
  notes.write(path, text)
  return path
}
const addPdf = (folder: string, name: string): string => notes.saveFile(folder, name, new Uint8Array([37, 80, 68, 70]))
const highlight = (path: string, quote: string) => pdfs.add(path, { page: 2, kind: 'highlight', color: 'yellow', rects: [], quote, comment: '' })

const cardsIn = (folder: string, query: string, limit?: number): string[] =>
  service.searchCards(query, cardScopeOf(service.decks(), folder), limit).map((card) => card.front)
const notesIn = (folder: string, query: string): string[] => notes.search(query, undefined, folder).map((note) => note.path)
const pdfsIn = (folder: string, query: string): string[] => pdfs.search(query, undefined, folder).map((pdf) => pdf.path)

describe('searching the cards of a space', () => {
  it('finds a card behind more newer hits elsewhere than the limit', () => {
    addCard(deckIn('Bio', 'Cells'), 'cell wall')
    const other = deckIn('Law', 'Prisons')
    for (let i = 0; i < 20; i++) addCard(other, `cell ${i}`)
    expect(service.searchCards('cell', null, 5).map((card) => card.front)).not.toContain('cell wall')
    expect(cardsIn('Bio', 'cell', 5)).toEqual(['cell wall'])
  })

  it('covers subdecks, folders and nested spaces, but no folder with a similar name', () => {
    const cells = deckIn('Bio', 'Cells')
    addCard(service.createDeck('Organelles', cells).id, 'term in a subdeck')
    addCard(deckIn('Bio/Genetics/DNA', 'Bases'), 'term in a nested folder')
    addCard(deckIn('Biology', 'Plants'), 'term in Biology')
    addCard(deckIn('Old/Bio', 'Archive'), 'term in another Bio')
    addCard(1, 'term in no folder')
    expect(cardsIn('Bio', 'term').sort()).toEqual(['term in a nested folder', 'term in a subdeck'])
    expect(cardsIn('Bio/Genetics', 'term')).toEqual(['term in a nested folder'])
    expect(decksInFolder(service.decks(), 'Bio').map((deck) => deck.name).sort()).toEqual(['Bases', 'Cells', 'Organelles'])
  })

  it('finds nothing in a space without decks', () => {
    notes.ensureFolder('Empty')
    addCard(1, 'term')
    expect(cardsIn('Empty', 'term')).toEqual([])
  })

  it('takes % and _ literally in the query and in the folder name', () => {
    const percent = deckIn('100%_done', 'Percent')
    addCard(percent, 'grew by 5%')
    addCard(percent, 'grew by 50')
    addCard(percent, 'snake_case')
    addCard(percent, 'snakeXcase')
    addCard(deckIn('100 a done', 'Decoy'), 'grew by 5% too')
    expect(cardsIn('100%_done', '5%')).toEqual(['grew by 5%'])
    expect(cardsIn('100%_done', 'e_c')).toEqual(['snake_case'])
  })
})

describe('searching the notes and PDFs of a space', () => {
  it('finds a note and a PDF behind more hits elsewhere than the limit', () => {
    for (let i = 0; i < 40; i++) {
      addNote('Aaa', `Cell ${i}`)
      addPdf('Aaa', `Cell ${i}.pdf`)
    }
    const note = addNote('Bio', 'Membranes', 'the cell wall')
    const pdf = addPdf('Bio', 'Membranes.pdf')
    highlight(pdf, 'the cell wall')
    expect(notes.search('cell').map((found) => found.path)).not.toContain(note)
    expect(pdfs.search('cell').map((found) => found.path)).not.toContain(pdf)
    expect(notesIn('Bio', 'cell')).toEqual([note])
    expect(pdfsIn('Bio', 'cell')).toEqual([pdf])
  })

  it('covers nested folders, but no folder with a similar name', () => {
    addNote('Bio/Genetics', 'Term')
    addPdf('Bio/Genetics', 'Term.pdf')
    addNote('Biology', 'Term')
    addPdf('Biology', 'Term.pdf')
    addNote('', 'Term')
    expect(notesIn('Bio', 'term')).toEqual(['Bio/Genetics/Term.md'])
    expect(pdfsIn('Bio', 'term')).toEqual(['Bio/Genetics/Term.pdf'])
    expect(notesIn('', 'term')).toHaveLength(3)
  })

  it('takes % and _ literally in the query and in the folder name', () => {
    addNote('100%_done', 'Growth', 'grew by 5%')
    addNote('100%_done', 'Size', 'grew by 50')
    addPdf('100%_done', 'snake_case.pdf')
    addPdf('100%_done', 'snakeXcase.pdf')
    addNote('100 a done', 'Decoy', 'grew by 5%')
    expect(notesIn('100%_done', '5%')).toEqual(['100%_done/Growth.md'])
    expect(pdfsIn('100%_done', 'e_c')).toEqual(['100%_done/snake_case.pdf'])
  })

  it('finds nothing in an empty or missing folder, and never leaves the notes folder', () => {
    notes.ensureFolder('Empty')
    addNote('', 'Term')
    for (const folder of ['Empty', 'Gone']) {
      expect(notesIn(folder, 'term')).toEqual([])
      expect(pdfsIn(folder, 'term')).toEqual([])
    }
    expect(() => notesIn('../elsewhere', 'term')).toThrow()
  })
})
