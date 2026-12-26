import type { PDFDocumentProxy } from 'pdfjs-dist'
import { expect, it } from 'vitest'
import { currentSectionId, isInSection, loadSections, type PdfSection } from './pdfOutline'

const item = (title: string, dest: unknown, items: unknown[] = [], count?: number) => ({ title, dest, items, count, url: null })

const doc = {
  getOutline: () =>
    Promise.resolve([
      item('Cells', [{ num: 1 }], [item('Membranes', 'membranes'), item('Broken', 'missing')], 2),
      item(' ', [6], [item('Glycolysis', [7])], -1)
    ]),
  getDestination: (name: string) => Promise.resolve(name === 'membranes' ? [{ num: 3 }] : null),
  getPageIndex: ({ num }: { num: number }) => Promise.resolve(num - 1)
} as unknown as PDFDocumentProxy

it('reads the pages behind named and explicit destinations', async () => {
  const [cells, second] = await loadSections(doc)
  expect(cells).toMatchObject({ id: '0', title: 'Cells', page: 1, open: true })
  expect(cells.items.map((s) => [s.id, s.page])).toEqual([['0.0', 3], ['0.1', null]])
  expect(second).toMatchObject({ title: 'Untitled', page: 7, open: false })
})

it('has no sections without an outline', async () => {
  expect(await loadSections({ getOutline: () => Promise.resolve(null) } as unknown as PDFDocumentProxy)).toEqual([])
})

it('finds the section a page belongs to', async () => {
  const sections = await loadSections(doc)
  expect(currentSectionId(sections, 2)).toBe('0')
  expect(currentSectionId(sections, 5)).toBe('0.0')
  expect(currentSectionId(sections, 9)).toBe('1.0')
  expect(currentSectionId([], 9)).toBeNull()
  expect(isInSection('0.0', sections[0])).toBe(true)
  expect(isInSection('1.0', sections[0])).toBe(false)
})

it('marks the last of several sections that begin on one page once that page is passed', () => {
  const section = (id: string, page: number, items: PdfSection[] = []): PdfSection => ({ id, title: id, page, dest: null, url: null, open: true, items })
  const sections = [section('0', 5, [section('0.0', 5), section('0.1', 5)]), section('1', 50)]
  expect(currentSectionId(sections, 5)).toBe('0')
  expect(currentSectionId(sections, 6)).toBe('0.1')
  expect(currentSectionId(sections, 50)).toBe('1')
})
