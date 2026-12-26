import { ChangeSet, Compartment, EditorState, StateEffect, StateField, Transaction, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import type { LiveAnswer, LiveCursor, TextChange } from '../../shared/liveNotes'
import { toneOf } from './memberTone'
import styles from './css/LiveNote.module.css'

const JOINED = -1
const TOGETHER_MS = 40

export interface LiveConnection {
  save(): Promise<boolean>
  leave(): Promise<void>
  baseFor(onDisk: string): string
}

const setCursors = StateEffect.define<readonly LiveCursor[]>()

class CaretWidget extends WidgetType {
  constructor(private readonly id: string, private readonly name: string, private readonly head: number) {
    super()
  }

  eq(other: CaretWidget): boolean {
    return other.id === this.id && other.name === this.name && other.head === this.head
  }

  toDOM(): HTMLElement {
    const caret = document.createElement('span')
    caret.className = `${styles.caret} ${styles[`tone-${toneOf(this.name)}`]}`
    caret.setAttribute('aria-hidden', 'true')
    const label = document.createElement('span')
    label.className = styles.name
    label.textContent = this.name
    caret.append(label)
    return caret
  }

  ignoreEvent(): boolean {
    return true
  }
}

const cursorsField = StateField.define<readonly LiveCursor[]>({
  create: () => [],
  update(cursors, tr) {
    for (const effect of tr.effects) if (effect.is(setCursors)) return effect.value
    return tr.docChanged && cursors.length ? cursors.map((one) => ({ ...one, anchor: tr.changes.mapPos(one.anchor), head: tr.changes.mapPos(one.head, 1) })) : cursors
  },
  provide: (field) => EditorView.decorations.from(field, decorate)
})

function decorate(cursors: readonly LiveCursor[]): DecorationSet {
  return Decoration.set(
    cursors.flatMap(({ id, name, anchor, head }) => {
      const [from, to] = [Math.min(anchor, head), Math.max(anchor, head)]
      const caret = Decoration.widget({ widget: new CaretWidget(id, name, head), side: 1 }).range(head)
      return from === to ? [caret] : [Decoration.mark({ class: `${styles.selection} ${styles[`tone-${toneOf(name)}`]}` }).range(from, to), caret]
    }),
    true
  )
}

const changesOf = (set: ChangeSet): TextChange[] => {
  const changes: TextChange[] = []
  set.iterChanges((from, to, _fromB, _toB, insert) => changes.push({ from, to, insert: insert.toString() }))
  return changes
}

const isRemote = (update: ViewUpdate): boolean => update.transactions.some((tr) => tr.annotation(Transaction.remote) === true)

class Live {
  private version = JOINED
  private unsent: ChangeSet
  private running: Promise<void> | null = null
  private again = false
  private wantsSave = false
  private saved = false
  private agreed: string | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  isOver = false

  constructor(
    private readonly session: string,
    private readonly view: EditorView,
    unsent: ChangeSet,
    private readonly mode: Compartment,
    private onDisk: string,
    private readonly onEnd: () => void
  ) {
    this.unsent = unsent
  }

  baseFor(onDisk: string): string {
    return onDisk === this.agreed ? onDisk : this.onDisk
  }

  noteUpdate(update: ViewUpdate): void {
    if (update.docChanged && !isRemote(update)) this.unsent = this.unsent.compose(update.changes)
    if ((update.docChanged && !isRemote(update)) || update.selectionSet || update.focusChanged) this.soon()
  }

  soon(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      if (this.view.composing) return this.soon()
      void this.run()
    }, TOGETHER_MS)
  }

  run(): Promise<void> {
    if (this.isOver) return Promise.resolve()
    this.again = true
    return (this.running ??= this.loop().finally(() => {
      this.running = null
    }))
  }

  async save(): Promise<boolean> {
    this.wantsSave = true
    this.saved = false
    await this.run()
    if (this.wantsSave && !this.isOver) await this.run()
    return this.saved
  }

  private async loop(): Promise<void> {
    while (this.again && !this.isOver) {
      this.again = false
      const sending = this.unsent
      const sent = this.view.state.doc.toString()
      this.unsent = ChangeSet.empty(sending.newLength)
      const save = this.wantsSave
      const { anchor, head } = this.view.state.selection.main
      const answer = await window.api
        .liveNoteSync(this.session, { version: this.version, changes: changesOf(sending), selection: this.view.hasFocus ? { anchor, head } : null, save })
        .catch(() => null)
      if (this.isOver) return
      if (!answer) return this.end()
      this.take(answer, sending)
      if (this.unsent.empty) this.agreed = this.view.state.doc.toString()
      else if (answer.accepted) this.agreed = sent
      if (save && answer.saved) {
        this.onDisk = sent
        this.wantsSave = false
        this.saved = true
      }
    }
  }

  private take(answer: LiveAnswer, sending: ChangeSet): void {
    this.version = answer.version
    const { view } = this
    const effects: StateEffect<unknown>[] = []
    if (view.state.readOnly === answer.canEdit) effects.push(this.mode.reconfigure(EditorState.readOnly.of(!answer.canEdit)))
    if (answer.accepted) {
      effects.push(setCursors.of(this.placed(answer.cursors, this.unsent)))
      return view.dispatch({ effects })
    }
    const own = sending.compose(this.unsent)
    if (!answer.canEdit && !own.empty) return this.end()
    let theirs = ChangeSet.empty(sending.length)
    for (const changes of answer.changes) theirs = theirs.compose(ChangeSet.of(changes, theirs.newLength, '\n'))
    this.unsent = own.map(theirs)
    this.again = answer.canEdit && (!this.unsent.empty || this.wantsSave)
    effects.push(setCursors.of(this.placed(answer.cursors, this.unsent)))
    view.dispatch({ changes: theirs.map(own, true), effects, annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)] })
  }

  private placed(cursors: readonly LiveCursor[], own: ChangeSet): LiveCursor[] {
    return cursors.map((one) => ({ ...one, anchor: own.mapPos(Math.min(one.anchor, own.length)), head: own.mapPos(Math.min(one.head, own.length), 1) }))
  }

  private end(): void {
    this.stop()
    this.onEnd()
  }

  stop(): void {
    this.isOver = true
    clearTimeout(this.timer)
  }
}

export async function joinLive(path: string, view: EditorView, base: string, onEnd: (ended: LiveConnection) => void): Promise<LiveConnection | null> {
  let live: Live | null = null
  let early = ChangeSet.empty(view.state.doc.length)
  const place = new Compartment()
  const mode = new Compartment()
  const follow: Extension = EditorView.updateListener.of((update) => {
    if (live) return live.isOver ? undefined : live.noteUpdate(update)
    if (update.docChanged) early = early.compose(update.changes)
  })
  view.dispatch({ effects: StateEffect.appendConfig.of(place.of([follow, cursorsField, mode.of([])])) })
  const remove = (): void => {
    if (view.dom.isConnected) view.dispatch({ effects: place.reconfigure([]) })
  }
  const session = await window.api.liveNoteJoin(path, view.state.doc.toString(), base).catch(() => null)
  if (!session) {
    remove()
    return null
  }
  live = new Live(session, view, early, mode, base, () => {
    stopListening()
    remove()
    onEnd(connection)
  })
  const stopListening = window.api.onLiveNote((changed) => {
    if (changed === session) live.soon()
  })
  const connection: LiveConnection = {
    save: () => live.save(),
    baseFor: (onDisk) => live.baseFor(onDisk),
    leave: async () => {
      if (live.isOver) return
      await live.run()
      live.stop()
      stopListening()
      remove()
      await window.api.liveNoteLeave(session).catch(() => {})
    }
  }
  void live.run()
  return connection
}
