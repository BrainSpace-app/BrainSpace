import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { allNotes, isWithin, movedPath } from '../shared/notes'
import {
  isPdfPath,
  pdfName,
  relinkPdfRefs,
  type PdfAnnotation,
  type PdfAnnotationInput,
  type PdfAnnotationPatch,
  type PdfFile,
  type PdfMatch
} from '../shared/pdfs'
import type { Notes } from './notes'

const META_DIR = '.pdf-annotations'

function encodeMetaKey(path: string): string {
  return Buffer.from(path, 'utf8').toString('base64url') + '.json'
}

/**
 * Annotations and search for PDFs living inside the unified Notes / Spaces workspace (`Notes`).
 * Stored in a hidden `.pdf-annotations/` folder so `Notes.tree()` and `Notes.files()` stay clean.
 */
export class PdfAnnotations {
  constructor(private readonly notes: Notes) {}

  private metaPath(pdfPath: string): string {
    this.notes.absolute(pdfPath)
    return join(this.notes.root, META_DIR, encodeMetaKey(pdfPath))
  }

  listPdfs(folder = ''): PdfFile[] {
    return this.notes
      .files(folder)
      .filter((f) => isPdfPath(f.path))
      .map((f): PdfFile => ({ kind: 'pdf', path: f.path, name: pdfName(f.name) }))
  }

  list(pdfPath: string): PdfAnnotation[] {
    const file = this.metaPath(pdfPath)
    if (!existsSync(file)) return []
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      return Array.isArray(parsed) ? (parsed as PdfAnnotation[]) : []
    } catch {
      return []
    }
  }

  private save(pdfPath: string, annotations: PdfAnnotation[]): void {
    const file = this.metaPath(pdfPath)
    if (annotations.length === 0) {
      if (existsSync(file)) rmSync(file, { force: true })
      return
    }
    mkdirSync(join(this.notes.root, META_DIR), { recursive: true })
    writeFileSync(file, JSON.stringify(annotations, null, 2), 'utf8')
  }

  add(pdfPath: string, input: PdfAnnotationInput, now = Date.now()): PdfAnnotation {
    if (!existsSync(this.notes.absolute(pdfPath))) throw new Error('This PDF was moved or deleted')
    const annotation: PdfAnnotation = {
      id: randomUUID(),
      page: Math.max(1, Math.floor(input.page)),
      kind: input.kind,
      color: input.color,
      rects: input.rects,
      quote: input.quote,
      comment: input.comment,
      createdAt: now,
      updatedAt: now
    }
    const list = this.list(pdfPath)
    list.push(annotation)
    this.save(pdfPath, list)
    return annotation
  }

  update(pdfPath: string, id: string, patch: PdfAnnotationPatch, now = Date.now()): PdfAnnotation {
    const list = this.list(pdfPath)
    const index = list.findIndex((a) => a.id === id)
    if (index < 0) throw new Error('Annotation not found')
    const next: PdfAnnotation = { ...list[index], ...patch, updatedAt: now }
    list[index] = next
    this.save(pdfPath, list)
    return next
  }

  delete(pdfPath: string, id: string): void {
    const list = this.list(pdfPath)
    const next = list.filter((a) => a.id !== id)
    if (next.length !== list.length) this.save(pdfPath, next)
  }

  /** Moves annotation metadata and updates `[[pdf:...]]` links in notes after a PDF or folder moves/renames. */
  relocate(before: PdfFile[], from: string, to: string): void {
    if (from === to) return
    const affected = before.filter((pdf) => isWithin(pdf.path, from))
    if (affected.length === 0) return
    for (const pdf of affected) {
      const oldMeta = this.metaPath(pdf.path)
      if (!existsSync(oldMeta)) continue
      const newMeta = this.metaPath(movedPath(pdf.path, from, to))
      mkdirSync(join(this.notes.root, META_DIR), { recursive: true })
      renameSync(oldMeta, newMeta)
    }
    for (const note of allNotes(this.notes.tree())) {
      const text = this.notes.read(note.path)
      const next = relinkPdfRefs(text, before, (path) => movedPath(path, from, to))
      if (next !== text) this.notes.write(note.path, next)
    }
  }

  /** Removes annotation metadata for a deleted PDF or folder. */
  remove(path: string): void {
    const affected = this.listPdfs('').filter((pdf) => isWithin(pdf.path, path))
    for (const pdf of affected) {
      const meta = this.metaPath(pdf.path)
      if (existsSync(meta)) rmSync(meta, { force: true })
    }
  }

  search(query: string, limit = 30): PdfMatch[] {
    const needle = query.trim().toLowerCase()
    if (!needle) return []
    const files = this.listPdfs('')
    const byName = files.filter((f) => f.name.toLowerCase().includes(needle))
    const matches: PdfMatch[] = byName.map((f) => ({
      path: f.path,
      name: f.name,
      page: null,
      annotationId: null,
      snippet: ''
    }))
    for (const file of files) {
      if (matches.length >= limit) break
      for (const ann of this.list(file.path)) {
        if (matches.length >= limit) break
        const text = `${ann.comment} ${ann.quote}`.trim()
        if (!text.toLowerCase().includes(needle)) continue
        const snippet = (ann.comment.trim() || ann.quote.trim()).slice(0, 140)
        matches.push({
          path: file.path,
          name: file.name,
          page: ann.page,
          annotationId: ann.id,
          snippet: `p. ${ann.page} · ${snippet}`
        })
      }
    }
    return matches.slice(0, limit)
  }
}
