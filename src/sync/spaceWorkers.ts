import type { WorkingOn } from '../shared/spaceActivity'
import { HERE_FOR_MS } from '../shared/sharedSpaces'
import { isUid } from './libraryTree'

export type OpenItem = { path: string } | { deckId: number }

interface Opened {
  item: OpenItem
  isTold: boolean
}

export class SpaceWorkers {
  private readonly opened = new Map<string, Opened>()
  private readonly seen = new Map<string, Map<string, { at: number; uid: string }>>()
  private told = ''

  constructor(private readonly clock: () => number) {}

  open(doc: string, item: OpenItem | null): void {
    if (!item) return void this.opened.delete(doc)
    const before = this.opened.get(doc)
    if (!before || JSON.stringify(before.item) !== JSON.stringify(item)) this.opened.set(doc, { item, isTold: false })
  }

  openIn(doc: string): OpenItem | null {
    return this.opened.get(doc)?.item ?? null
  }

  tell(doc: string, item: OpenItem | null): void {
    const opened = this.opened.get(doc)
    if (opened && opened.item === item) opened.isTold = true
  }

  untold(): string[] {
    return [...this.opened].filter(([, { isTold }]) => !isTold).map(([doc]) => doc)
  }

  saw(doc: string, name: string, on: unknown): void {
    const people = this.seen.get(doc) ?? new Map<string, { at: number; uid: string }>()
    if (typeof on === 'string' && isUid(on)) people.set(name, { at: this.clock(), uid: on })
    else people.delete(name)
    this.seen.set(doc, people)
  }

  in(doc: string, isMember: (name: string) => boolean, itemAt: (uid: string) => Pick<WorkingOn, 'path' | 'deckId'> | null): WorkingOn[] {
    return [...(this.seen.get(doc) ?? [])].flatMap(([name, { at, uid }]) => {
      const item = this.clock() - at < HERE_FOR_MS && isMember(name) ? itemAt(uid) : null
      return item ? [{ name, ...item }] : []
    })
  }

  takeChanged(): string[] {
    const now = new Map([...this.seen].map(([doc, people]) => [doc, [...people].filter(([, { at }]) => this.clock() - at < HERE_FOR_MS).map(([name, { uid }]) => `${name}/${uid}`).sort().join('\n')]))
    const text = JSON.stringify([...now])
    if (text === this.told) return []
    const before = new Map(this.told ? (JSON.parse(this.told) as [string, string][]) : [])
    this.told = text
    return [...now].filter(([doc, people]) => (before.get(doc) ?? '') !== people).map(([doc]) => doc)
  }
}
