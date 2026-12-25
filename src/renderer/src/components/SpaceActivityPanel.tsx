import { X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SharedSpaceSummary } from '../../../shared/sharedSpaces'
import type { ActivityEntry, ActivityQuery } from '../../../shared/spaceActivity'
import styles from '../css/SpaceActivityPanel.module.css'
import { spaceName } from '../sharedSpaces'
import { closeActivity, markSeen, useActivity, type OpenActivity } from '../spaceActivityStore'
import { byDay, itemName, plainSentence, sentence, timeOfDay, workingLabel } from '../spaceActivityText'
import { errorMessage } from '../util'
import { MemberAvatar } from './MemberAvatars'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './shadcn/sheet'
import { Spinner } from './shadcn/spinner'
import type { ActivityTarget } from './SpaceActivityHost'

const PAGE = 40
const EVERYONE = 'everyone'
const person = (name: string): string => `by:${name}`

interface Feed {
  entries: ActivityEntry[] | null
  hasMore: boolean
  isLoadingMore: boolean
  error: string | null
  retry: () => void
  more: () => void
}

function useFeed(space: string, { by, path, deckId }: ActivityQuery): Feed {
  const version = useActivity((state) => state.versions[space] ?? 0)
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [isLoadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const turn = useRef(0)
  const shown = useRef(entries)
  useEffect(() => {
    shown.current = entries
  }, [entries])
  const query = useMemo((): ActivityQuery => ({ ...(by === undefined ? {} : { by }), ...(path === undefined ? {} : { path }), ...(deckId === undefined ? {} : { deckId }) }), [by, path, deckId])

  useEffect(() => {
    const mine = ++turn.current
    setLoadingMore(false)
    window.api.spaceActivity(space, { ...query, limit: Math.max(PAGE, shown.current?.length ?? 0) }).then(
      (page) => {
        if (mine !== turn.current) return
        setEntries(page.entries)
        setHasMore(page.hasMore)
        setError(null)
      },
      (reason) => {
        if (mine === turn.current) setError(errorMessage(reason))
      }
    )
  }, [space, query, version, attempt])

  const more = useCallback((): void => {
    const last = shown.current?.at(-1)
    if (!last) return
    const mine = turn.current
    setLoadingMore(true)
    setError(null)
    window.api.spaceActivity(space, { ...query, before: last.id, limit: PAGE }).then(
      (page) => {
        if (mine !== turn.current) return
        const known = new Set(shown.current?.map((entry) => entry.id))
        setEntries((now) => [...(now ?? []), ...page.entries.filter((entry) => !known.has(entry.id))])
        setHasMore(page.hasMore && page.entries.length > 0)
        setLoadingMore(false)
      },
      (reason) => {
        if (mine !== turn.current) return
        setError(errorMessage(reason))
        setLoadingMore(false)
      }
    )
  }, [space, query])
  const retry = useCallback(() => {
    setError(null)
    if (shown.current) more()
    else setAttempt((n) => n + 1)
  }, [more])
  return { entries, hasMore, isLoadingMore, error, retry, more }
}

function Entry({ entry, onOpen }: { entry: ActivityEntry; onOpen: (target: ActivityTarget) => void }) {
  const words = sentence(entry)
  const time = timeOfDay(entry.at)
  const content = (
    <>
      <MemberAvatar member={{ name: entry.by, me: entry.me, here: false, state: 'member' }} />
      <span className={styles.sentence}>
        <strong>{words.who}</strong> {words.what}
        {words.was && (
          <>
            {' '}
            <span className={styles.item}>{words.was}</span> to
          </>
        )}
        {words.name && (
          <>
            {' '}
            <span className={styles.item}>{words.name}</span>
          </>
        )}
      </span>
      <time className={styles.time} dateTime={new Date(entry.at).toISOString()}>
        {entry.isNew && <span aria-hidden className={styles.dot} />}
        {time}
      </time>
    </>
  )
  const isGone = entry.path === null && entry.deckId === null
  if (isGone)
    return (
      <div className={styles.entry} data-new={entry.isNew || undefined}>
        {content}
        {entry.isNew && <span className={styles.spoken}>New</span>}
      </div>
    )
  return (
    <button
      type="button"
      className={styles.entry}
      data-new={entry.isNew || undefined}
      aria-label={`${plainSentence(words)}, ${time}${entry.isNew ? ', new' : ''}`}
      onClick={() => onOpen({ path: entry.path, deckId: entry.deckId, folder: entry.kind === 'folder' || entry.kind === 'page' })}
    >
      {content}
    </button>
  )
}

function More({ isLoading, count, onMore }: { isLoading: boolean; count: number; onMore: () => void }) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isLoading || !end.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && onMore(), {
      root: end.current.closest('[data-activity-list]'),
      rootMargin: '200px 0px'
    })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [isLoading, count, onMore])
  return (
    <div ref={end} className={styles.more}>
      {isLoading ? (
        <Spinner aria-label="Loading more" />
      ) : (
        <Button variant="ghost" size="sm" onClick={onMore}>
          Show more
        </Button>
      )}
    </div>
  )
}

function Problem({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Alert variant="destructive" className={styles.problem}>
      <AlertDescription>
        {message}
        <Button variant="outline" size="sm" className={styles.retry} onClick={onRetry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  )
}

function Entries({
  space,
  query,
  empty,
  onOpen,
  onLoaded
}: {
  space: SharedSpaceSummary
  query: ActivityQuery
  empty: string
  onOpen: (target: ActivityTarget) => void
  onLoaded: (entries: readonly ActivityEntry[]) => void
}) {
  const { entries, hasMore, isLoadingMore, error, retry, more } = useFeed(space.path, query)
  useEffect(() => {
    if (entries) onLoaded(entries)
  }, [entries, onLoaded])
  if (!entries)
    return error ? (
      <Problem message={error} onRetry={retry} />
    ) : (
      <div className={styles.waiting}>
        <Spinner aria-label="Loading activity" />
      </div>
    )
  if (entries.length === 0) return <p className={styles.empty}>{empty}</p>
  return (
    <>
      {byDay(entries, Date.now()).map((day) => (
        <section key={day.key} aria-label={day.name}>
          <h3 className={styles.day}>{day.name}</h3>
          <ul className={styles.entries}>
            {day.entries.map((entry) => (
              <li key={entry.id}>
                <Entry entry={entry} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {error ? <Problem message={error} onRetry={retry} /> : hasMore && <More isLoading={isLoadingMore} count={entries.length} onMore={more} />}
    </>
  )
}

function WorkingNow({ onOpen }: { onOpen: (target: ActivityTarget) => void }) {
  const workers = useActivity((state) => state.workers)
  const decks = useActivity((state) => state.decks)
  const shown = workers.flatMap((one) => {
    const item = workingLabel(one, (id) => decks.find((deck) => deck.id === id)?.name)
    return item ? [{ one, item }] : []
  })
  if (shown.length === 0) return null
  return (
    <section aria-label="Working on now">
      <h3 className={styles.day}>Now</h3>
      <div className={styles.now}>
        {shown.map(({ one, item }) => (
          <button
            key={one.name}
            type="button"
            className={styles.worker}
            aria-label={`${one.name} has ${item} open`}
            title={`${one.name} · ${item}`}
            onClick={() => onOpen({ path: one.path, deckId: one.deckId })}
          >
            <MemberAvatar member={{ name: one.name, here: true, state: 'member', me: false }} small />
            <span className={styles.name}>{one.name}</span>
            <span className={styles.item}>· {item}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function SpaceActivityPanel({ space, opened, onOpen }: { space: SharedSpaceSummary; opened: OpenActivity; onOpen: (target: ActivityTarget) => void }) {
  const [by, setBy] = useState(EVERYONE)
  const [item, setItem] = useState(opened.item)
  const [authors, setAuthors] = useState<readonly string[]>([])
  const hasNew = useRef(false)
  const unseen = useActivity((state) => state.unseen[space.path] ?? 0)
  const isWhole = item === null && by === EVERYONE

  const noteLoaded = useCallback(
    (entries: readonly ActivityEntry[]) => {
      setAuthors((now) => {
        const added = [...new Set(entries.map((entry) => entry.by))].filter((name) => !now.includes(name))
        return added.length ? [...now, ...added] : now
      })
      if (isWhole && (unseen > 0 || entries.some((entry) => entry.isNew))) hasNew.current = true
    },
    [isWhole, unseen]
  )
  useEffect(
    () => () => {
      if (hasNew.current) void markSeen(space.path)
    },
    [space.path]
  )

  const members = space.members.filter((member) => member.state === 'member').map((member) => member.name)
  const people = [...new Set([...members, ...authors])]
  const chosen = by === EVERYONE ? undefined : by.slice(person('').length)
  const query: ActivityQuery = {
    by: chosen,
    path: item && 'path' in item ? item.path : undefined,
    deckId: item && 'deckId' in item ? item.deckId : undefined
  }
  const openItem = (target: ActivityTarget): void => {
    closeActivity()
    onOpen(target)
  }
  return (
    <Sheet open onOpenChange={(open) => !open && closeActivity()}>
      <SheetContent
        className={styles.panel}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (opened.from?.isConnected) opened.from.focus()
        }}
      >
        <SheetHeader>
          <SheetTitle className={styles.title}>
            Activity <SheetDescription className={styles.space}>{spaceName(space.path)}</SheetDescription>
          </SheetTitle>
        </SheetHeader>
        <div className={styles.filters}>
          <Select value={by} onValueChange={setBy}>
            <SelectTrigger size="sm" aria-label="Show activity of" className={styles.people}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              <SelectItem value={EVERYONE}>Everyone</SelectItem>
              {people.map((name) => (
                <SelectItem key={name} value={person(name)}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {item && (
            <Button variant="outline" size="sm" className={styles.only} aria-label={`Only ${itemName(item.name)}. Show everything`} onClick={() => setItem(null)}>
              <span>{itemName(item.name)}</span> <X />
            </Button>
          )}
        </div>
        <div className={styles.list} data-activity-list tabIndex={0} role="region" aria-label="Changes">
          <WorkingNow onOpen={openItem} />
          <Entries
            key={`${by}\n${item ? 'item' : ''}`}
            space={space}
            query={query}
            empty={isWhole ? 'No changes yet.' : 'No changes for this filter.'}
            onOpen={openItem}
            onLoaded={noteLoaded}
          />
        </div>
      </SheetContent>
    </Sheet>
  )
}
