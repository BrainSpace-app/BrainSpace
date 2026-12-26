import { mergeText } from '../../shared/mergeText'
import type { PdfAnnotation, PdfAnnotationColor, PdfAnnotationInput } from '../../shared/pdfs'

const COMMENT_SAVE_DELAY = 400

interface TypedComment {
  base: string
  theirs: string
  timer: ReturnType<typeof setTimeout>
}

type Patch = { comment?: string; color?: PdfAnnotationColor }

export class PdfAnnotationStore {
  private list: PdfAnnotation[] = []
  private readonly typed = new Map<string, TypedComment>()
  private openId: string | null = null
  private isOpenGone = false
  private writing = 0
  private writes = 0
  private loads = 0
  private isStale = false
  private isClosed = false

  constructor(
    private readonly path: string,
    private readonly show: (list: PdfAnnotation[]) => void,
    private readonly fail: (error: unknown) => void
  ) {}

  start(): void {
    this.isClosed = false
    this.load()
  }

  stop(): void {
    this.isClosed = true
    for (const id of [...this.typed.keys()]) this.saveComment(id)
  }

  load(): void {
    if (this.writing) {
      this.isStale = true
      return
    }
    const { writes } = this
    const load = ++this.loads
    window.api.pdfAnnotations(this.path).then(
      (arrived) => {
        if (this.isClosed || load !== this.loads) return
        if (writes === this.writes) this.take(arrived)
        else this.load()
      },
      (e: unknown) => {
        if (!this.isClosed) this.fail(e)
      }
    )
  }

  hold(id: string | null): void {
    this.openId = id
    if (!this.isOpenGone) return
    this.isOpenGone = false
    this.load()
  }

  add(input: PdfAnnotationInput): Promise<PdfAnnotation> {
    return this.write(async () => {
      const created = await window.api.addPdfAnnotation(this.path, input)
      this.set([...this.list, created])
      return created
    })
  }

  remove(id: string): Promise<void> {
    clearTimeout(this.typed.get(id)?.timer)
    this.typed.delete(id)
    return this.write(async () => {
      await window.api.deletePdfAnnotation(this.path, id)
      this.set(this.list.filter((a) => a.id !== id))
    })
  }

  recolor(id: string, color: PdfAnnotationColor): void {
    this.save(id, { color })
  }

  type(id: string, comment: string): void {
    const shown = this.list.find((a) => a.id === id)
    if (!shown) return
    const { base, theirs, timer } = this.typed.get(id) ?? { base: shown.comment, theirs: shown.comment }
    clearTimeout(timer)
    this.typed.set(id, { base, theirs, timer: setTimeout(() => this.saveComment(id), COMMENT_SAVE_DELAY) })
    this.patch(id, { comment })
  }

  private saveComment(id: string): void {
    const { base, theirs, timer } = this.typed.get(id)!
    clearTimeout(timer)
    this.typed.delete(id)
    const mine = this.list.find((a) => a.id === id)?.comment
    if (mine !== undefined) this.save(id, { comment: mergeText(base, mine, theirs) ?? mine })
  }

  private save(id: string, patch: Patch): void {
    this.patch(id, patch)
    this.write(() => window.api.updatePdfAnnotation(this.path, id, patch).catch((e: unknown) => this.bringBack(id, e))).catch(this.fail)
  }

  private async bringBack(id: string, error: unknown): Promise<void> {
    const shown = this.list.find((a) => a.id === id)
    const isThere = (await window.api.pdfAnnotations(this.path)).some((a) => a.id === id)
    if (!shown || isThere) throw error
    await window.api.restorePdfAnnotation(this.path, { ...shown, updatedAt: Date.now() })
  }

  private async write<T>(work: () => Promise<T>): Promise<T> {
    this.writing++
    this.writes++
    try {
      return await work()
    } finally {
      this.writing--
      if (!this.writing && this.isStale && !this.isClosed) {
        this.isStale = false
        this.load()
      }
    }
  }

  private take(arrived: PdfAnnotation[]): void {
    const there = new Set(arrived.map((a) => a.id))
    const kept = this.list.filter((a) => !there.has(a.id) && (this.typed.has(a.id) || a.id === this.openId))
    this.isOpenGone = kept.some((a) => a.id === this.openId)
    const shown = arrived.map((mark) => {
      const typed = this.typed.get(mark.id)
      if (!typed) return mark
      typed.theirs = mark.comment
      return { ...mark, comment: this.list.find((a) => a.id === mark.id)?.comment ?? mark.comment }
    })
    this.set([...shown, ...kept])
  }

  private patch(id: string, patch: Patch): void {
    this.set(this.list.map((a) => (a.id === id ? { ...a, ...patch } : a)))
  }

  private set(list: PdfAnnotation[]): void {
    this.list = list
    if (!this.isClosed) this.show(list)
  }
}
