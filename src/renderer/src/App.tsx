import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { DeckInfo, MenuCommand } from '../../shared/api'
import { AddIcon, BrowseIcon, DecksIcon, Logo, StatsIcon, StudyIcon } from './components/Icons'
import { backup, exportCsv, importApkg, importCsv } from './data'
import { Add } from './views/Add'
import { Browse } from './views/Browse'
import { Decks } from './views/Decks'
import { Stats } from './views/Stats'
import { Study } from './views/Study'
import { errorMessage, type Notify } from './util'

type View = 'decks' | 'study' | 'add' | 'browse' | 'stats'

const NAV: { view: View; label: string; icon: () => ReactNode }[] = [
  { view: 'decks', label: 'Decks', icon: DecksIcon },
  { view: 'study', label: 'Study', icon: StudyIcon },
  { view: 'add', label: 'Add', icon: AddIcon },
  { view: 'browse', label: 'Browse', icon: BrowseIcon },
  { view: 'stats', label: 'Stats', icon: StatsIcon }
]

interface Toast {
  id: number
  message: string
  kind: 'ok' | 'error'
}

export function App() {
  const [view, setView] = useState<View>('decks')
  const [decks, setDecks] = useState<DeckInfo[]>([])
  const [deckId, setDeckId] = useState<number | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastId = useRef(0)
  const [focusNewDeck, setFocusNewDeck] = useState(0)

  const notify = useCallback<Notify>((message, kind = 'ok') => {
    const id = ++toastId.current
    setToast({ id, message, kind })
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 3500)
  }, [])

  const reload = useCallback(async () => {
    const list = await window.api.decks()
    setDecks(list)
    setDeckId((current) => {
      if (current !== null && list.some((d) => d.id === current)) return current
      return (list.find((d) => d.counts.new + d.counts.learning + d.counts.review > 0) ?? list[0])?.id ?? null
    })
  }, [])

  useEffect(() => {
    reload().catch((e) => notify(errorMessage(e), 'error'))
  }, [reload, notify])

  useEffect(() => {
    const actions: Record<MenuCommand, () => void | Promise<void>> = {
      decks: () => setView('decks'),
      study: () => setView('study'),
      add: () => setView('add'),
      browse: () => setView('browse'),
      stats: () => setView('stats'),
      newDeck: () => {
        setView('decks')
        setFocusNewDeck((n) => n + 1)
      },
      importApkg: () => importApkg(notify, reload),
      importCsv: () => (deckId === null ? notify('Create a deck first', 'error') : importCsv(deckId, notify, reload)),
      exportDeck: () => (deckId === null ? notify('Create a deck first', 'error') : exportCsv(deckId, notify)),
      exportAll: () => exportCsv(null, notify),
      backup: () => backup(notify)
    }
    return window.api.onMenu(async (command) => {
      try {
        await actions[command]()
      } catch (e) {
        notify(errorMessage(e), 'error')
      }
    })
  }, [deckId, notify, reload])

  const current = decks.find((d) => d.id === deckId)
  const dueOf = (d: DeckInfo): number => d.counts.new + d.counts.learning + d.counts.review
  const totalDue = decks.reduce((sum, d) => sum + dueOf(d), 0)

  const studyDeck = (id: number): void => {
    setDeckId(id)
    setView('study')
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          BrainSpace
        </div>
        {decks.length > 0 && (
          <label className="deck-picker">
            <span className="muted small">Current deck</span>
            <select value={deckId ?? ''} onChange={(e) => setDeckId(Number(e.target.value))}>
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <nav>
          {NAV.map(({ view: v, label, icon: Icon }) => (
            <button key={v} className={`nav ${view === v ? 'active' : ''}`} onClick={() => setView(v)}>
              <Icon />
              <span className="nav-label">{label}</span>
              {v === 'study' && current && dueOf(current) > 0 && <span className="badge">{dueOf(current)}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          {totalDue > 0 ? (
            <>
              <b>{totalDue}</b> cards waiting
              <span className="muted small"> across {decks.filter((d) => dueOf(d) > 0).length} decks</span>
            </>
          ) : (
            <span className="muted">All caught up</span>
          )}
        </div>
      </aside>

      <main>
        {view === 'decks' && <Decks decks={decks} onStudy={studyDeck} reload={reload} notify={notify} focusNewDeck={focusNewDeck} />}
        {view === 'study' &&
          (current ? (
            <Study
              key={current.id}
              deckId={current.id}
              deckName={current.name}
              onDone={() => setView('decks')}
              onChanged={() => void reload()}
              notify={notify}
            />
          ) : null)}
        {view === 'add' && current && (
          <Add decks={decks} deckId={current.id} onDeckChange={setDeckId} onAdded={() => void reload()} notify={notify} />
        )}
        {view === 'browse' && <Browse decks={decks} onChanged={() => void reload()} notify={notify} />}
        {view === 'stats' && <Stats decks={decks} notify={notify} />}
      </main>

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.message}
        </div>
      )}
    </div>
  )
}
