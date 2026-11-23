import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { CollectionInfo, DeckInfo, SpaceInfo } from '../../../shared/api'
import { allNotes, type NoteEntry } from '../../../shared/notes'
import { busiestDeck, busiestSpace, dueCount, learnedShare, outsideSpaces, studyMinutes } from '../../../shared/spaces'
import { ChevronIcon, MoreIcon, NoteIcon, PlusIcon } from '../components/Icons'
import { SpaceBadge } from '../components/SpaceBadge'
import { Button } from '../components/shadcn/button'
import { ButtonGroup } from '../components/shadcn/button-group'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/shadcn/card'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/shadcn/dialog'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../components/shadcn/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/shadcn/dropdown-menu'
import { Input } from '../components/shadcn/input'
import { Progress } from '../components/shadcn/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/shadcn/select'
import { DeckIcon } from '../components/ui'
import { useRun } from '../hooks'
import { examText, plural, type Notify } from '../util'
import styles from '../css/Spaces.module.css'

const NO_COLLECTION = 'none'

/** The start screen: every space as a tile, grouped by collection, where to continue, and what is in no space. */
export function Spaces({
  spaces,
  collections,
  decks,
  notes,
  onOpenSpace,
  onOpenDeck,
  onOpenNote,
  onStudy,
  reload,
  notify,
  newSpaceRequest
}: {
  spaces: SpaceInfo[]
  collections: CollectionInfo[]
  decks: DeckInfo[]
  notes: NoteEntry[]
  onOpenSpace: (id: number) => void
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onStudy: (deckId: number) => void
  reload: () => Promise<void>
  notify: Notify
  /** Bumped by the menu's New… (⌘N). */
  newSpaceRequest: number
}) {
  const [adding, setAdding] = useState(false)
  const [addingCollection, setAddingCollection] = useState(false)
  /** The collection the new space goes in: its id, or NO_COLLECTION. */
  const [newIn, setNewIn] = useState(NO_COLLECTION)
  const [renaming, setRenaming] = useState<number | null>(null)
  /** The space being dragged, and the collection under it (null: Other spaces). */
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null | undefined>(undefined)
  const run = useRun(notify)
  const openNewSpace = (): void => {
    setNewIn(NO_COLLECTION)
    setAdding(true)
  }
  const seenNewSpace = useRef(newSpaceRequest)
  useEffect(() => {
    if (newSpaceRequest === seenNewSpace.current) return
    seenNewSpace.current = newSpaceRequest
    setNewIn(NO_COLLECTION)
    setAdding(true)
  }, [newSpaceRequest])

  const create = (name: string): void =>
    void run(async () => {
      const space = await window.api.createSpace(name, newIn === NO_COLLECTION ? null : Number(newIn))
      setAdding(false)
      await reload()
      onOpenSpace(space.id)
    })

  const createCollection = (name: string): void =>
    void run(async () => {
      await window.api.createCollection(name)
      setAddingCollection(false)
      await reload()
    })

  const renameCollection = (c: CollectionInfo, name: string): void =>
    void run(async () => {
      await window.api.renameCollection(c.id, name)
      setRenaming(null)
      await reload()
    })

  const deleteCollection = (c: CollectionInfo): void =>
    void run(async () => {
      await window.api.deleteCollection(c.id)
      await reload()
      notify(`Deleted the collection “${c.name}”. Its spaces stay.`)
    })

  const moveToCollection = (s: SpaceInfo, c: CollectionInfo | null): void =>
    void run(async () => {
      await window.api.moveSpaceToCollection(s.id, c?.id ?? null)
      await reload()
      notify(c ? `Moved “${s.name}” to “${c.name}”` : `Took “${s.name}” out of its collection`)
    })

  const endDrag = (): void => {
    setDragging(null)
    setOver(undefined)
  }

  /** Lets a dragged space tile drop into the collection (null: out of any). */
  const dropTarget = (target: CollectionInfo | null) => {
    const id = target?.id ?? null
    return {
      onDragOver: (e: DragEvent): void => {
        if (dragging === null) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(id)
      },
      onDragLeave: (e: DragEvent): void => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === id ? undefined : o))
      },
      onDrop: (e: DragEvent): void => {
        e.preventDefault()
        const space = spaces.find((s) => s.id === dragging)
        endDrag()
        if (space && (space.collectionId ?? null) !== id) moveToCollection(space, target)
      }
    }
  }
  const dropClass = (id: number | null): string => (dragging !== null && over === id ? styles.dropOver : '')

  const tile = (s: SpaceInfo) => (
    <SpaceTile
      key={s.id}
      space={s}
      collections={collections}
      dragging={dragging === s.id}
      onDragStart={() => setDragging(s.id)}
      onDragEnd={endDrag}
      onOpen={() => onOpenSpace(s.id)}
      onMove={(c) => moveToCollection(s, c)}
    />
  )
  const known = new Set(collections.map((c) => c.id))
  const loose = spaces.filter((s) => s.collectionId === null || !known.has(s.collectionId))

  const next = busiestSpace(spaces)
  const nextDeck = next && busiestDeck(next, decks)
  const outside = outsideSpaces(spaces, decks, notes)
  const looseNotes = [...outside.notes.filter((e) => e.kind === 'note'), ...allNotes(outside.notes.filter((e) => e.kind === 'folder'))]

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Your spaces</h1>
          <p className={styles.lead}>Open a subject to find its decks, notes and study progress.</p>
        </div>
        <ButtonGroup aria-label="Create">
          <Button variant="outline" size="lg" onClick={openNewSpace}>
            <PlusIcon />
            New space
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="lg" className={styles.splitMenu} aria-label="More to create" title="More to create">
                <ChevronIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setAddingCollection(true)}>New collection</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      </div>


      {next && nextDeck && (
        <section aria-label="Continue" className={styles.continue}>
          <SpaceBadge space={next} size="lg" />
          <div className={styles.continueText}>
            <div className={styles.eyebrow}>Suggested session · {next.name}</div>
            <div className={styles.continueTitle}>
              {nextDeck.name}
            </div>
            <div className={styles.muted}>
              {plural(dueCount(nextDeck.counts), 'card')} ready · About {plural(studyMinutes(dueCount(nextDeck.counts)), 'minute')}.
              {next.examDate !== null && ` ${examText(next.examDate)}`}
            </div>
          </div>
          <Button variant="outline" size="lg" onClick={() => onOpenSpace(next.id)}>Open space</Button>
          <Button size="lg" onClick={() => onStudy(nextDeck.id)}>
            Start studying
          </Button>
        </section>
      )}

      {collections.map((c) => {
        const members = spaces.filter((s) => s.collectionId === c.id)
        const due = members.reduce((sum, s) => sum + dueCount(s.counts), 0)
        return (
          <Collapsible key={c.id} defaultOpen asChild>
            <section aria-label={c.name} className={`${styles.collection} ${dropClass(c.id)}`} {...dropTarget(c)}>
            {renaming === c.id ? (
              <NameForm
                id={`collection-${c.id}-name`}
                label="Name of the collection"
                initial={c.name}
                submit="Rename"
                onSubmit={(name) => renameCollection(c, name)}
                onCancel={() => setRenaming(null)}
              />
            ) : (
              <div className={styles.collectionHead}>
                <CollapsibleTrigger className={styles.collectionTrigger}>
                  <ChevronIcon />
                  <span className={styles.collectionName}>{c.name}</span>
                  <span className={styles.small}>
                    {plural(members.length, 'space')}
                    {due > 0 && ` · ${plural(due, 'card')} to review`}
                  </span>
                </CollapsibleTrigger>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`${c.name}: more`} title="More">
                      <MoreIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setRenaming(c.id)}>Rename…</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => deleteCollection(c)}>Delete collection</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            <CollapsibleContent>
              {members.length ? (
                <div className={styles.grid}>{members.map(tile)}</div>
              ) : (
                <p className={styles.empty}>No spaces yet. Drag a space here, or choose “Move to {c.name}” in its ⋯ menu.</p>
              )}
            </CollapsibleContent>
            </section>
          </Collapsible>
        )
      })}

      {collections.length > 0 && <h2 className={styles.sectionTitle}>Other spaces</h2>}
      <section
        aria-label={collections.length ? 'Other spaces' : 'All spaces'}
        className={`${styles.grid} ${dropClass(null)}`}
        {...(collections.length ? dropTarget(null) : {})}
      >
        {loose.map(tile)}

        {loose.length === 0 && (
          <p className={styles.empty}>
            {collections.length ? 'Drag a space here to take it out of its collection.' : 'No spaces yet. Create one with New space.'}
          </p>
        )}
      </section>

      {adding && (
        <NewDialog
          id="new-space"
          title="New space"
          placeholder="e.g. Organic Chemistry"
          hint="A space holds everything for one subject: its flashcards and its notes."
          submit="Create space"
          onCreate={create}
          onClose={() => setAdding(false)}
        >
          {collections.length > 0 && (
            <>
              <label className={styles.eyebrow} id="new-space-collection">
                Collection
              </label>
              <Select value={newIn} onValueChange={setNewIn}>
                <SelectTrigger aria-labelledby="new-space-collection">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value={NO_COLLECTION}>No collection</SelectItem>
                  {collections.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        </NewDialog>
      )}
      {addingCollection && (
        <NewDialog
          id="new-collection"
          title="New collection"
          placeholder="e.g. Semester 1"
          hint="A collection groups several spaces on this page. Drag spaces into it afterwards."
          submit="Create collection"
          onCreate={createCollection}
          onClose={() => setAddingCollection(false)}
        />
      )}

      {(outside.decks.length > 0 || looseNotes.length > 0) && (
        <Collapsible className={styles.outside}>
          <CollapsibleTrigger className={styles.outsideTrigger}>
            <ChevronIcon />
            Not in a space
            <span className={styles.small}>
              {plural(outside.decks.length, 'deck')} · {plural(looseNotes.length, 'note')}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className={styles.outsideList}>
            {outside.decks.map((d) => (
              <div key={d.id} className={styles.outsideRow}>
                <button className={styles.outsideOpen} onClick={() => onOpenDeck(d.id)}>
                  <DeckIcon deck={d} className={styles.deckIcon} />
                  <span>{d.name}</span>
                  <span className={styles.small}>{plural(d.total, 'card')}</span>
                </button>
                {spaces.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">Move to a space</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {spaces.map((s) => (
                        <DropdownMenuItem
                          key={s.id}
                          onSelect={() =>
                            void run(async () => {
                              await window.api.moveDeckToSpace(d.id, s.id)
                              await reload()
                              notify(`Moved “${d.name}” to “${s.name}”`)
                            })
                          }
                        >
                          {s.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            ))}
            {looseNotes.map((n) => (
              <div key={n.path} className={styles.outsideRow}>
                <button className={styles.outsideOpen} title={n.path} onClick={() => onOpenNote(n.path)}>
                  <span className={styles.noteIcon}>
                    <NoteIcon />
                  </span>
                  <span>{n.name}</span>
                </button>
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}

/** A space's tile; with collections, dragging it or its ⋯ menu moves it between them. */
function SpaceTile({
  space: s,
  collections,
  dragging,
  onDragStart,
  onDragEnd,
  onOpen,
  onMove
}: {
  space: SpaceInfo
  collections: CollectionInfo[]
  dragging: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onOpen: () => void
  onMove: (collection: CollectionInfo | null) => void
}) {
  const due = dueCount(s.counts)
  const learned = Math.round(learnedShare(s.progress) * 100)
  const others = collections.filter((c) => c.id !== s.collectionId)
  const inOne = collections.some((c) => c.id === s.collectionId)
  return (
    <Card
      className={`${styles.tile} ${dragging ? styles.dragging : ''}`}
      draggable={collections.length > 0}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', s.name)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      // a click anywhere opens the space, except in its ⋯ menu (whose items React bubbles here from their portal)
      onClick={(e) => {
        const target = e.target as Element
        if (e.currentTarget.contains(target) && !target.closest('[data-slot="card-action"]')) onOpen()
      }}
    >
      <CardHeader className={styles.tileHeader}>
        <div className={styles.tileHead}>
          <SpaceBadge space={s} />
          <div className={styles.tileName}>
            <CardTitle className={styles.tileTitle}>
              {/* for the keyboard; its click reaches the card's */}
              <button className={styles.tileOpen}>{s.name}</button>
            </CardTitle>
            {s.examDate !== null && <CardDescription>{examText(s.examDate)}</CardDescription>}
          </div>
        </div>
        {collections.length > 0 && (
          <CardAction className={styles.tileAction}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className={styles.tileMenu} aria-label={`${s.name}: more`} title="More">
                  <MoreIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {others.map((c) => (
                  <DropdownMenuItem key={c.id} onSelect={() => onMove(c)}>
                    Move to {c.name}
                  </DropdownMenuItem>
                ))}
                {inOne && <DropdownMenuItem onSelect={() => onMove(null)}>Remove from collection</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className={styles.tileBody}>
        <span className={styles.tileCounts}>
          {plural(s.total, 'card')} · {plural(s.deckIds.length, 'deck')} · {plural(s.noteCount, 'note')}
        </span>
        <div className={styles.learned}>
          <div className={styles.learnedRow}>
            <span>Learned</span>
            <span>{learned}%</span>
          </div>
          <Progress value={learned} color={s.color} aria-label={`${s.name}: ${learned}% learned`} />
        </div>
      </CardContent>
      <CardFooter className={styles.tileFooter}>
        <span className={due ? styles.due : styles.done}>{due ? `${plural(due, 'card')} to review` : 'All done for today'}</span>
      </CardFooter>
    </Card>
  )
}

/** A name field with Cancel and a submit button, closed with Escape. */
function NameForm({
  id,
  label,
  placeholder,
  initial,
  submit,
  onSubmit,
  onCancel
}: {
  id: string
  label: string
  placeholder?: string
  initial?: string
  submit: string
  onSubmit: (name: string) => void
  onCancel: () => void
}) {
  return (
    <form
      className={styles.nameForm}
      onSubmit={(e) => {
        e.preventDefault()
        const name = new FormData(e.currentTarget).get('name')
        if (typeof name === 'string' && name.trim()) onSubmit(name)
      }}
    >
      <label className={styles.eyebrow} htmlFor={id}>
        {label}
      </label>
      <Input id={id} name="name" autoFocus defaultValue={initial} placeholder={placeholder} onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
      <span className={styles.formButtons}>
        <Button type="button" variant="outline" size="lg" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="lg">
          {submit}
        </Button>
      </span>
    </form>
  )
}

/** Asks for the name of a new space or collection. */
function NewDialog({
  id,
  title,
  placeholder,
  hint,
  submit,
  onCreate,
  onClose,
  children
}: {
  id: string
  title: string
  placeholder: string
  hint: string
  submit: string
  onCreate: (name: string) => void
  onClose: () => void
  /** More fields, below the name. */
  children?: ReactNode
}) {
  const [name, setName] = useState('')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <form
          id={id}
          className={styles.dialogForm}
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) onCreate(name)
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{hint}</DialogDescription>
          </DialogHeader>
          <div className={styles.dialogFields}>
            <label className={styles.eyebrow} htmlFor={`${id}-name`}>
              Name
            </label>
            <Input id={`${id}-name`} autoFocus value={name} placeholder={placeholder} onChange={(e) => setName(e.target.value)} />
            {children}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" size="lg">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" size="lg" disabled={!name.trim()}>
              {submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
