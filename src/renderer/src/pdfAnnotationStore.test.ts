import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PdfAnnotation, PdfAnnotationPatch } from '../../shared/pdfs'
import { PdfAnnotationStore } from './pdfAnnotationStore'

const mark = (id: string, comment = ''): PdfAnnotation => ({ id, page: 1, kind: 'note', color: 'yellow', rects: [], quote: '', comment, createdAt: 1, updatedAt: 1 })

let disk: PdfAnnotation[]
let shown: PdfAnnotation[]
let store: PdfAnnotationStore
let reads: number
const fail = vi.fn()
const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const comments = (list: PdfAnnotation[]): string[] => list.map(({ comment }) => comment)
const arrive = async (list: PdfAnnotation[]): Promise<void> => {
  disk = list
  store.load()
  await settle()
}

beforeEach(async () => {
  vi.useFakeTimers()
  fail.mockClear()
  reads = 0
  disk = [mark('a', 'one'), mark('b', 'two')]
  const api = {
    pdfAnnotations: () => {
      reads++
      return Promise.resolve(structuredClone(disk))
    },
    addPdfAnnotation: (_path: string, input: object) => {
      const made = { ...mark('new'), ...input }
      disk = [...disk, made]
      return Promise.resolve(made)
    },
    updatePdfAnnotation: (_path: string, id: string, patch: PdfAnnotationPatch) => {
      if (!disk.some((a) => a.id === id)) return Promise.reject(new Error('Annotation not found'))
      disk = disk.map((a) => (a.id === id ? { ...a, ...patch } : a))
      return Promise.resolve(disk.find((a) => a.id === id))
    },
    deletePdfAnnotation: (_path: string, id: string) => {
      disk = disk.filter((a) => a.id !== id)
      return Promise.resolve()
    },
    restorePdfAnnotation: (_path: string, annotation: PdfAnnotation) => {
      disk = [...disk, annotation]
      return Promise.resolve()
    }
  }
  vi.stubGlobal('window', { api })
  store = new PdfAnnotationStore('Slides.pdf', (list) => (shown = list), fail)
  store.start()
  await settle()
})
afterEach(() => {
  store.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shows marks that came, changed and went', async () => {
  await arrive([{ ...mark('b', 'changed'), color: 'pink' }, mark('c', 'three')])
  expect(shown).toEqual(disk)
})

it('keeps what is being typed when something arrives, and both texts when they fit together', async () => {
  store.type('a', 'one\nmine')
  await arrive([mark('a', 'theirs\none'), mark('b', 'theirs')])
  expect(comments(shown)).toEqual(['one\nmine', 'theirs'])
  await settle(400)
  expect(comments(disk)).toEqual(['theirs\none\nmine', 'theirs'])
  expect(shown).toEqual(disk)
})

it('does not write an old text over one that came for another mark', async () => {
  store.type('a', 'mine')
  disk = [mark('a', 'one'), mark('b', 'theirs')]
  await settle(400)
  expect(comments(disk)).toEqual(['mine', 'theirs'])
})

it('brings a mark back that another deleted while its comment was being typed', async () => {
  store.type('a', 'still typing')
  await arrive([mark('b', 'two')])
  expect(comments(shown).sort()).toEqual(['still typing', 'two'])
  await settle(400)
  expect(comments(disk).sort()).toEqual(['still typing', 'two'])
  expect(fail).not.toHaveBeenCalled()
})

it('keeps an open mark that another deleted until it is closed', async () => {
  store.hold('a')
  await arrive([mark('b', 'two')])
  expect(shown).toHaveLength(2)
  store.hold(null)
  await settle()
  expect(comments(shown)).toEqual(['two'])
})

it('drops a list that was read before its own change was written', async () => {
  store.load()
  const old = structuredClone(disk)
  vi.spyOn(window.api, 'pdfAnnotations').mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(old), 50)))
  store.load()
  store.recolor('a', 'blue')
  await settle(100)
  expect(shown.map(({ color }) => color)).toEqual(['blue', 'yellow'])
  expect(shown).toEqual(disk)
})

it('reads the marks once for a change, and nothing for its own', async () => {
  reads = 0
  await store.remove('b')
  await store.add({ page: 1, kind: 'note', color: 'yellow', rects: [], quote: '', comment: '' })
  await settle(5000)
  expect(reads).toBe(0)
  store.load()
  await settle()
  expect(reads).toBe(1)
})

it('saves the typed text when the PDF is closed', async () => {
  store.type('a', 'last words')
  store.stop()
  await settle()
  expect(comments(disk)).toEqual(['last words', 'two'])
})
