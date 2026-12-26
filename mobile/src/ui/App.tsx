import { ChartColumn, GraduationCap, Settings as SettingsIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { EVERYTHING } from '../../../src/shared/dataChange'
import type { DeckInfo } from '../../../src/shared/api'
import { progressOf } from '../../../src/shared/sync'
import { errorMessage, type Notify } from '../../../src/renderer/src/util'
import { AddCardSheet } from './AddCard'
import { useImport } from './importDeck'
import { Learn } from './Learn'
import { LoadFailure } from './LoadFailure'
import { Settings } from './Settings'
import { Stats } from './Stats'
import { Study, type StudyTarget } from './Study'
import styles from './css/App.module.css'

type Tab = 'learn' | 'stats' | 'settings'

const TABS: { tab: Tab; label: string; icon: ReactNode }[] = [
  { tab: 'learn', label: 'Learn', icon: <GraduationCap size={26} /> },
  { tab: 'stats', label: 'Statistics', icon: <ChartColumn size={26} /> },
  { tab: 'settings', label: 'Settings', icon: <SettingsIcon size={26} /> }
]

interface Toast {
  message: string
  kind: 'ok' | 'error'
  undo?: () => Promise<void>
}

/** The phone app: studying first. Three tabs, a study session over them, and a sheet to add a card. */
export function App() {
  const [tab, setTab] = useState<Tab>('learn')
  const [decks, setDecks] = useState<DeckInfo[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [studying, setStudying] = useState<StudyTarget | null>(null)
  const [adding, setAdding] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  // a screen pushed over a tab (Settings' Sync) closes on the back gesture before the app does
  const closeTop = useRef<(() => void) | null>(null)

  const timer = useRef<number>(undefined)
  const notify: Notify = useCallback((message, kind = 'ok', undo) => {
    window.clearTimeout(timer.current)
    setToast({ message, kind, undo })
    timer.current = window.setTimeout(() => setToast(null), undo ? 6000 : 3500)
  }, [])

  const loaded = useRef(false)
  const reload = useCallback(async () => {
    try {
      setDecks(await window.api.decks())
      loaded.current = true
      setFailure(null)
    } catch (e) {
      if (loaded.current) notify(`Could not refresh the decks: ${errorMessage(e)}`, 'error')
      else setFailure(errorMessage(e))
    }
  }, [notify])
  useEffect(() => {
    void reload()
    const offData = window.api.onDataChanged((change = EVERYTHING) => {
      if (change.cards || change.settings) void reload()
    })
    const offSync = window.api.onSyncStatus((status) => {
      if (!progressOf(status)) void reload()
    })
    return () => {
      offData()
      offSync()
    }
  }, [reload])

  const { importDeck, opening, dialog, handleBack } = useImport(decks ?? [], notify, reload)

  const closeStudy = useCallback(() => {
    setStudying(null)
    void reload()
  }, [reload])

  // Android's back button: close what is on top, else leave the app
  useEffect(
    () =>
      window.api.onBack(() => {
        if (handleBack()) return
        if (adding) setAdding(false)
        else if (studying) closeStudy()
        else if (closeTop.current) closeTop.current()
        else if (tab !== 'learn') setTab('learn')
        else void window.api.minimizeWindow()
      }),
    [adding, studying, tab, closeStudy, handleBack]
  )

  if (failure !== null) {
    return (
      <div className={styles.app}>
        <LoadFailure message={failure} />
      </div>
    )
  }

  return (
    <div className={styles.app}>
      <main className={styles.content}>
        {tab === 'learn' && (
          <Learn
            decks={decks}
            onStudy={setStudying}
            onAdd={() => setAdding(true)}
            onImport={importDeck}
            opening={opening}
            onSync={() => setTab('settings')}
          />
        )}
        {tab === 'stats' && <Stats decks={decks} notify={notify} />}
        {tab === 'settings' && <Settings onImport={importDeck} opening={opening} notify={notify} closeTop={closeTop} />}
      </main>

      <nav className={styles.tabBar} aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.tab}
            type="button"
            className={`${styles.tab} ${t.tab === tab ? styles.tabActive : ''}`}
            aria-current={t.tab === tab ? 'page' : undefined}
            onClick={() => setTab(t.tab)}
          >
            {t.icon}
            <span className={styles.tabLabel}>{t.label}</span>
          </button>
        ))}
      </nav>

      {studying && <Study target={studying} onClose={closeStudy} notify={notify} />}

      {decks && <AddCardSheet open={adding} decks={decks} onClose={() => setAdding(false)} onAdded={reload} notify={notify} />}
      {dialog}

      <div className={`${styles.toastRegion} ${studying ? styles.toastAboveRatings : ''}`} role="status" aria-live="polite">
        {toast && (
          <div className={`${styles.toast} ${toast.kind === 'error' ? styles.toastError : ''}`}>
            <span>{toast.message}</span>
            {toast.undo && (
              <button
                type="button"
                className={styles.toastUndo}
                onClick={() => {
                  const undo = toast.undo!
                  setToast(null)
                  undo()
                    .then(reload)
                    .catch((e: unknown) => notify(errorMessage(e), 'error'))
                }}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
