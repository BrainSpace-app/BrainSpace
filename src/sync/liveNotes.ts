import type * as Y from 'yjs'
import type { LiveAnswer, LiveStep } from '../shared/liveNotes'
import type { LiveTexts } from './library'
import { LiveNote, readLiveMessage, type LiveMessage, type LiveSource } from './liveNote'
import { PresenceLimited } from './server'

export const SEND_GAP_MS = 600
export const LIVE_GAP_MS = 150
const BURST = 80
const REFILL_MS = 700
const CHECK_EVERY_MS = 10_000
const KEEP_MS = 60_000
const RETRY_MS = 5_000

export interface LiveFile {
  text: string
  write(text: string): boolean
}

export interface LiveHost {
  clock: () => number
  find(path: string): { doc: string; uid: string } | null
  source(doc: string, uid: string): LiveSource | null
  file(path: string): LiveFile | null
  isOpen(doc: string): boolean
  isLive?(): boolean
  canWrite(doc: string): boolean
  mayWrite(doc: string, name: string): boolean
  send(doc: string, uid: string, message: LiveMessage): Promise<void>
  changed(session: string): void
  keep(doc: string, ending: readonly string[]): void
}

interface Session {
  doc: string
  uid: string
  path: string
}

const keyOf = (doc: string, uid: string): string => `${doc}/${uid}`

export class LiveNotes implements LiveTexts {
  private readonly notes = new Map<string, LiveNote>()
  private readonly sessions = new Map<string, Session>()
  private readonly pumps = new Map<string, ReturnType<typeof setTimeout> | null>()
  private checks: ReturnType<typeof setInterval> | null = null
  private isStopped = false
  private readonly spent = new Map<string, { count: number; at: number }>()

  constructor(private readonly host: LiveHost, private gapMs = SEND_GAP_MS) {}

  get isOpen(): boolean {
    return this.notes.size > 0
  }

  get isWatched(): boolean {
    return this.sessions.size > 0
  }

  get isEdited(): boolean {
    return [...this.notes.values()].some((note) => note.isEdited && !note.isOver)
  }

  join(path: string, shown: string, base: string): string | null {
    const place = this.host.find(path)
    const file = place && this.host.file(path)
    if (!place || !file || this.isStopped) return null
    const { doc, uid } = place
    const source = this.host.source(doc, uid)
    if (!source) return null
    const known = this.notes.get(keyOf(doc, uid))
    const note = known && !known.isOver ? known : LiveNote.open(uid, source, this.host.clock)
    const session = crypto.randomUUID()
    if (!note?.join(session, { shown, base, onDisk: file.text, synced: source.synced }, this.host.canWrite(doc))) return null
    this.notes.set(keyOf(doc, uid), note)
    this.sessions.set(session, { doc, uid, path })
    this.checks ??= setInterval(() => this.checkAll(), CHECK_EVERY_MS)
    this.tellOthers(doc, uid, session)
    this.pump(doc)
    return session
  }

  sync(session: string, step: LiveStep): LiveAnswer | null {
    const at = this.sessions.get(session)
    const note = at && this.notes.get(keyOf(at.doc, at.uid))
    if (!at || !note) return null
    const before = note.version
    const answer = note.isOver || !this.host.isOpen(at.doc) ? null : note.step(session, step, this.host.canWrite(at.doc))
    if (!answer) return this.end(at.doc, at.uid)
    const saved = step.save === true && answer.accepted
    if (saved && !this.save(note, at)) return this.end(at.doc, at.uid)
    if (note.version !== before) this.tellOthers(at.doc, at.uid, note.version === answer.version ? session : undefined)
    this.pump(at.doc)
    return { ...answer, saved }
  }

  private save(note: LiveNote, { doc, uid, path }: Session): boolean {
    const file = this.host.file(path)
    if (!file) return false
    const text = note.textFor(file.text, this.host.source(doc, uid)?.synced ?? null)
    if (text === null) return false
    if (text !== file.text && !file.write(text)) return false
    note.saved(text)
    this.host.keep(doc, [])
    return true
  }

  leave(session: string): void {
    const at = this.sessions.get(session)
    if (!at) return
    this.sessions.delete(session)
    const note = this.notes.get(keyOf(at.doc, at.uid))
    note?.leave(session)
    this.pump(at.doc)
    this.rest()
  }

  receive(doc: string, from: string, uid: string, sent: unknown): void {
    const note = this.notes.get(keyOf(doc, uid))
    const message = note?.isWatched ? readLiveMessage(sent) : null
    if (!note || !message) return
    note.receive(from, message, this.host.mayWrite(doc, from))
    this.tellOthers(doc, uid)
    this.pump(doc)
  }

  private end(doc: string, uid: string): null {
    const key = keyOf(doc, uid)
    if (this.notes.has(key)) this.host.keep(doc, [uid])
    this.tellOthers(doc, uid)
    for (const [session, at] of this.sessions) if (keyOf(at.doc, at.uid) === key) this.sessions.delete(session)
    this.notes.get(key)?.destroy()
    this.notes.delete(key)
    this.rest()
    return null
  }

  private rest(): void {
    if (this.sessions.size || !this.checks) return
    clearInterval(this.checks)
    this.checks = null
  }

  private tellOthers(doc: string, uid: string, except?: string): void {
    for (const [session, at] of this.sessions) if (session !== except && at.doc === doc && at.uid === uid) this.host.changed(session)
  }

  private checkAll(): void {
    for (const { doc, uid } of new Map([...this.sessions.values()].map((at) => [keyOf(at.doc, at.uid), at])).values()) {
      this.notes.get(keyOf(doc, uid))?.askForCheck()
      this.tellOthers(doc, uid)
      this.pump(doc)
    }
  }

  private pump(doc: string): void {
    if (this.pumps.has(doc) || this.isStopped) return
    this.pumps.set(doc, null)
    void this.sendNext(doc)
  }

  private next(doc: string): { uid: string; message: LiveMessage } | null {
    for (const [key, note] of this.notes) {
      if (!key.startsWith(`${doc}/`)) continue
      const message = note.next(this.host.canWrite(doc))
      if (!message) continue
      this.notes.delete(key)
      this.notes.set(key, note)
      return { uid: note.uid, message }
    }
    return null
  }

  private async sendNext(doc: string): Promise<void> {
    const next = this.host.isOpen(doc) ? this.next(doc) : null
    if (!next) return void this.pumps.delete(doc)
    let wait = this.gapAfterSending(doc)
    try {
      await this.host.send(doc, next.uid, next.message)
    } catch (e) {
      wait = e instanceof PresenceLimited ? e.retryAfter * 1000 : RETRY_MS
      this.notes.get(keyOf(doc, next.uid))?.askForCheck()
    }
    if (this.isStopped) return
    this.pumps.set(doc, setTimeout(() => void this.sendNext(doc), wait))
  }

  private gapAfterSending(doc: string): number {
    const now = this.host.clock()
    const before = this.spent.get(doc)
    const count = Math.max(0, (before?.count ?? 0) - (now - (before?.at ?? now)) / REFILL_MS) + 1
    this.spent.set(doc, { count, at: now })
    return this.host.isLive?.() && count < BURST ? Math.min(LIVE_GAP_MS, this.gapMs) : Math.max(this.gapMs, this.host.isLive?.() ? REFILL_MS : 0)
  }

  exchange(scope: string, doc: Y.Doc): string[] {
    const typed: string[] = []
    for (const [key, note] of this.notes) {
      if (!key.startsWith(`${scope}/`)) continue
      if (note.leftAt !== null && !note.isEdited && this.host.clock() - note.leftAt >= KEEP_MS) {
        note.destroy()
        this.notes.delete(key)
        continue
      }
      const before = note.version
      if (note.exchange(doc, this.host.canWrite(scope))) typed.push(note.uid)
      if (note.version !== before || note.isOver) this.tellOthers(scope, note.uid)
    }
    return typed
  }

  give(scope: string, doc: Y.Doc): string[] {
    return [...this.notes].flatMap(([key, note]) => (key.startsWith(`${scope}/`) && note.give(doc) ? [note.uid] : []))
  }

  holds(scope: string, uid: string, text: string): boolean {
    return this.notes.get(keyOf(scope, uid))?.holds(text) ?? false
  }

  takeBase(scope: string, uid: string, synced: string | null): string | null {
    const note = this.notes.get(keyOf(scope, uid))
    return note ? note.takeBase(synced) : synced
  }

  stop(): void {
    this.isStopped = true
    if (this.checks) clearInterval(this.checks)
    for (const timer of this.pumps.values()) if (timer) clearTimeout(timer)
    const ending = new Map<string, string[]>()
    for (const [key, { uid }] of this.notes) {
      const doc = key.slice(0, -uid.length - 1)
      ending.set(doc, [...(ending.get(doc) ?? []), uid])
    }
    for (const [doc, uids] of ending) this.host.keep(doc, uids)
    for (const note of this.notes.values()) note.destroy()
    this.notes.clear()
    this.sessions.clear()
  }
}
