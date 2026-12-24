import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Notes } from '../notes'
import { PdfAnnotations } from '../pdfAnnotations'
import { movedPath } from '../../shared/notes'
import { formatPdfRef, formatPdfWikiLink, isPdfPath, parsePdfRef, pdfSnippetMarkdown, relinkPdfCardRefs, relinkPdfRefs } from '../../shared/pdfs'

let root: string
let notes: Notes
let pdfs: PdfAnnotations

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), 'brainspace-pdfs-')), 'Notes')
  notes = new Notes(root)
  pdfs = new PdfAnnotations(notes)
})

afterEach(() => rmSync(join(root, '..'), { recursive: true, force: true }))

describe('PdfAnnotations inside Notes / Spaces folders', () => {
  it('lists PDFs inside folders and ignores hidden annotation metadata', () => {
    notes.saveFile('Biology/Week 1', 'Lecture 1.pdf', new Uint8Array([37, 80, 68, 70]))
    notes.createNote('Biology/Week 1', 'Summary')
    pdfs.add('Biology/Week 1/Lecture 1.pdf', {
      page: 1,
      kind: 'highlight',
      color: 'yellow',
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }],
      quote: 'ATP',
      comment: ''
    })

    expect(pdfs.listPdfs('')).toEqual([{ kind: 'pdf', path: 'Biology/Week 1/Lecture 1.pdf', name: 'Lecture 1' }])
    expect(notes.files('')).toEqual([{ path: 'Biology/Week 1/Lecture 1.pdf', name: 'Lecture 1.pdf', bytes: 4 }])
  })

  it('puts a deleted annotation back under its old id, once', () => {
    const path = notes.saveFile('Math', 'Algebra.pdf', new Uint8Array([37, 80, 68, 70]))
    const ann = pdfs.add(path, { page: 2, kind: 'highlight', color: 'pink', rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }], quote: 'Trace', comment: 'Exam' })
    pdfs.delete(path, ann.id)
    expect(pdfs.list(path)).toEqual([])
    pdfs.restoreAnnotation(path, ann)
    pdfs.restoreAnnotation(path, ann)
    expect(pdfs.list(path)).toEqual([ann])
  })

  it('stores, updates, deletes and searches annotations and keeps them across folder move/rename with note relinking', () => {
    const path = notes.saveFile('Math', 'Linear Algebra.pdf', new Uint8Array([37, 80, 68, 70]))
    const notePath = notes.createNote('', 'Index')
    notes.write(notePath, `See ${formatPdfWikiLink(path, 4)} for details.\n`)

    const ann = pdfs.add(
      path,
      {
        page: 4,
        kind: 'region',
        color: 'yellow',
        rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.3 }],
        quote: 'Eigenvalues of a symmetric matrix are real',
        comment: 'Key theorem for midterm'
      },
      1000
    )

    expect(pdfs.list(path)).toEqual([ann])
    const updated = pdfs.update(path, ann.id, { comment: 'Key theorem for final', color: 'blue' }, 2000)
    expect(updated.comment).toBe('Key theorem for final')
    expect(updated.color).toBe('blue')

    expect(pdfs.search('eigenvalues')).toEqual([
      {
        path,
        name: 'Linear Algebra',
        page: 4,
        annotationId: ann.id,
        snippet: 'p. 4 · Key theorem for final'
      }
    ])

    const before = pdfs.listPdfs('')
    notes.createFolder('', 'Archive')
    const moved = notes.move('Math', 'Archive')
    pdfs.relocate(before, 'Math', moved)

    const movedPdf = 'Archive/Math/Linear Algebra.pdf'
    expect(pdfs.list(movedPdf)).toHaveLength(1)
    expect(pdfs.list(path)).toEqual([])
    expect(readFileSync(join(root, notePath), 'utf8')).toBe(
      `See [[pdf:${movedPdf}#page=4|Linear Algebra · p. 4]] for details.\n`
    )

    pdfs.delete(movedPdf, ann.id)
    expect(pdfs.list(movedPdf)).toEqual([])
  })

  it('keeps the .pdf extension when a PDF is renamed', () => {
    const path = notes.saveFile('Math', 'Linear Algebra.pdf', new Uint8Array([37, 80, 68, 70]))
    expect(notes.rename(path, 'Lineare Algebra')).toBe('Math/Lineare Algebra.pdf')
    expect(pdfs.listPdfs('Math')).toEqual([{ kind: 'pdf', path: 'Math/Lineare Algebra.pdf', name: 'Lineare Algebra' }])
  })

  it('removes the annotations of a deleted folder and restores them for undo', () => {
    const path = notes.saveFile('Math', 'Linear Algebra.pdf', new Uint8Array([37, 80, 68, 70]))
    const other = notes.saveFile('Biology', 'Cells.pdf', new Uint8Array([37, 80, 68, 70]))
    const input = { page: 1, kind: 'highlight' as const, color: 'yellow' as const, rects: [], quote: 'x', comment: '' }
    pdfs.add(path, input)
    pdfs.add(other, input)
    rmSync(join(root, 'Math'), { recursive: true })

    const backup = pdfs.remove('Math')
    notes.saveFile('Math', 'Linear Algebra.pdf', new Uint8Array([37, 80, 68, 70]))
    expect(pdfs.list(path)).toEqual([])
    expect(pdfs.list(other)).toHaveLength(1)

    pdfs.restore(backup)
    expect(pdfs.list(path)).toHaveLength(1)
  })
})

describe('the files the annotations are stored in', () => {
  const pdf = new Uint8Array([37, 80, 68, 70])
  const mark = { page: 1, kind: 'highlight' as const, color: 'yellow' as const, rects: [{ x: 0, y: 0, w: 1, h: 0.1 }], quote: 'q', comment: '' }
  const stored = (): string[] => readdirSync(join(root, '.pdf-annotations'))

  it('keeps the annotations of PDFs whose names differ in letter case apart, also on a disk that ignores it', () => {
    notes.saveFile('', 'aaa.pdf', pdf)
    notes.saveFile('', 'aaG.pdf', pdf)
    pdfs.add('aaa.pdf', mark)
    pdfs.add('aaG.pdf', { ...mark, quote: 'other' })
    expect(new Set(stored().map((file) => file.toLowerCase())).size).toBe(2)
    expect(pdfs.list('aaa.pdf').map((a) => a.quote)).toEqual(['q'])
    expect(pdfs.remove('aaa.pdf').map((p) => p.path)).toEqual(['aaa.pdf'])
    expect(pdfs.list('aaG.pdf').map((a) => a.quote)).toEqual(['other'])
  })

  it('names the file the same length for a PDF deep in folders', () => {
    const folder = Array.from({ length: 8 }, (_, i) => `A folder with a rather long name ${i}`).join('/')
    const path = notes.saveFile(folder, 'Lecture.pdf', pdf)
    pdfs.add(path, mark)
    pdfs.relocate(pdfs.listPdfs(''), path, `${folder}/Lecture with a new and even longer name than before.pdf`)
    expect(stored().every((file) => file.length < 100)).toBe(true)
  })

  it('reads and moves annotations stored under the old file names', () => {
    notes.saveFile('Math', 'Algebra.pdf', pdf)
    const old = { ...mark, id: 'old', createdAt: 1, updatedAt: 1 }
    mkdirSync(join(root, '.pdf-annotations'), { recursive: true })
    writeFileSync(join(root, '.pdf-annotations', Buffer.from('Math/Algebra.pdf').toString('base64url') + '.json'), JSON.stringify([old]))
    expect(pdfs.list('Math/Algebra.pdf')).toEqual([old])
    pdfs.add('Math/Algebra.pdf', mark)
    expect(pdfs.list('Math/Algebra.pdf')).toHaveLength(2)
    expect(stored()).toHaveLength(1)
    expect(pdfs.remove('Math').map((p) => p.annotations.length)).toEqual([2])
    expect(stored()).toEqual([])
  })

  it('keeps the annotations under the old name when the new file cannot be written', () => {
    notes.saveFile('Math', 'Algebra.pdf', pdf)
    const old = { ...mark, id: 'old', createdAt: 1, updatedAt: 1 }
    const folder = join(root, '.pdf-annotations')
    mkdirSync(folder, { recursive: true })
    const legacy = Buffer.from('Math/Algebra.pdf').toString('base64url') + '.json'
    writeFileSync(join(folder, legacy), JSON.stringify([old]))
    // a folder in the new file's place makes writing it fail
    mkdirSync(join(folder, createHash('sha256').update('Math/Algebra.pdf').digest('hex') + '.json'))
    expect(() => pdfs.add('Math/Algebra.pdf', mark)).toThrow()
    expect(stored()).toContain(legacy)
    expect(stored().filter((file) => file.endsWith('.tmp'))).toEqual([])
  })
})

describe('PDF reference helpers', () => {
  it('writes a snippet whose crop links to the page, and a link after the text without a crop', () => {
    const snippet = { path: 'Math/Week 1.pdf', page: 2, annotationId: 'a1', quote: 'Line one\nLine two', comment: 'Why' }
    expect(pdfSnippetMarkdown({ ...snippet, image: 'attachments/pdf p2.png' })).toBe(
      '[![Week 1 · p. 2](<attachments/pdf p2.png>)](<pdf:Math/Week 1.pdf#page=2&ann=a1>)\n\n> Line one\n> Line two\n\nWhy'
    )
    expect(pdfSnippetMarkdown({ ...snippet, image: null, comment: '' })).toBe('> Line one\n> Line two\n\n[[pdf:Math/Week 1.pdf#page=2&ann=a1|Week 1 · p. 2]]')
  })

  it('relinks a crop that links to a moved PDF', () => {
    const before = [{ kind: 'pdf' as const, path: 'Math/Week 1.pdf', name: 'Week 1' }]
    const crop = (path: string) => `[![Week 1 · p. 2](crop.png)](<pdf:${path}#page=2>)`
    expect(relinkPdfRefs(crop('Math/Week 1.pdf'), before, () => 'Archive/Week 1.pdf')).toBe(crop('Archive/Week 1.pdf'))
  })

  it('points the PDF chips in card HTML at the moved PDF', () => {
    const html = '<p><span data-pdf-ref="pdf:Math/Week 1.pdf#page=4&amp;ann=a1">Week 1 · p. 4</span></p>'
    expect(relinkPdfCardRefs(html, (path) => movedPath(path, 'Math', 'Archive/Math'))).toBe(
      '<p><span data-pdf-ref="pdf:Archive/Math/Week 1.pdf#page=4&amp;ann=a1">Week 1 · p. 4</span></p>'
    )
    expect(relinkPdfCardRefs(html, (path) => movedPath(path, 'Biology', 'Archive'))).toBe(html)
  })

  it('formats, parses and relinks PDF references', () => {
    expect(isPdfPath('Course/Slides.PDF')).toBe(true)
    expect(isPdfPath('Course/Notes.md')).toBe(false)
    const ref = formatPdfRef('Course/Week 1.pdf', 7, 'ann-42')
    expect(ref).toBe('pdf:Course/Week 1.pdf#page=7&ann=ann-42')
    expect(parsePdfRef(ref)).toEqual({ path: 'Course/Week 1.pdf', page: 7, annotationId: 'ann-42' })
    expect(parsePdfRef('not-a-pdf')).toBeNull()

    const before = [{ kind: 'pdf' as const, path: 'Math/Week 1.pdf', name: 'Week 1' }]
    expect(relinkPdfRefs('See [[pdf:Math/Week 1.pdf#page=2|Week 1 · p. 2]].', before, () => 'Archive/Week 1.pdf')).toBe(
      'See [[pdf:Archive/Week 1.pdf#page=2|Week 1 · p. 2]].'
    )
    mkdirSync(join(root, 'empty'), { recursive: true })
    writeFileSync(join(root, 'empty', 'a.txt'), 'hi')
    expect(pdfs.listPdfs('empty')).toEqual([])
  })
})
