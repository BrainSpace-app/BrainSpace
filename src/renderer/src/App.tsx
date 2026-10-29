import { useCallback, useEffect, useRef, useState } from 'react'
import type { CardRecord, DeckInfo } from '../../shared/api'
import { useAppearance } from './appearance'
import { AddCardsDialog } from './components/AddCardsDialog'
import { CardEditor } from './components/Cards'
import { Sidebar } from './components/Sidebar'
import { Dashboard } from './views/Dashboard'
import { Settings } from './views/Settings'
import { Study } from './views/Study'
import { errorMessage, type Notify } from './util'

/** What the main area shows. A null deck id stands for "All decks". */
type Route =
  | { page: 'deck'; id: number | null }
  | { page: 'study'; id: number }
  | { page: 'settings' }

interface Toast {
  id: number
  message: string
  kind: 'ok' | 'error'
  undo?: () => Promise<void>
}

export function App() {
  const [appearance, setAppearance] = useAppearance()
  const [route, setRoute] = useState<Route>({ page: 'deck', id: null })
  const [decks, setDecks] = useState<DeckInfo[]>([])
  /** Bumped on every reload, so pages refetch their cards and statistics. */
  const [version, setVersion] = useState(0)
  const [editingCard, setEditingCard] = useState<CardRecord | null>(null)
  /** The deck the "Add cards" dialog opens with, while it is open. */
  const [addingTo, setAddingTo] = useState<number | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastId = useRef(0)

  const notify = useCallback<Notify>((message, kind = 'ok', undo) => {
    const id = ++toastId.current
    setToast({ id, message, kind, undo })
    // leave time to reach the Undo button
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), undo ? 7000 : 3500)
  }, [])

  const reload = useCallback(async () => {
    setDecks(await window.api.decks())
    setVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    reload().catch((e) => notify(errorMessage(e), 'error'))
  }, [reload, notify])

  // the open deck was deleted: go back to the overview
  const routeId = 'id' in route ? route.id : null
  useEffect(() => {
    if (routeId !== null && decks.length > 0 && !decks.some((d) => d.id === routeId)) setRoute({ page: 'deck', id: null })
  }, [decks, routeId])

  const open = (id: number | null): void => setRoute({ page: 'deck', id })
  const deckOf = (id: number | null): DeckInfo | undefined => decks.find((d) => d.id === id)

  let content = null
  if (route.page === 'deck') {
    content = (
      <Dashboard
        decks={decks}
        deckId={route.id}
        version={version}
        layout={appearance.subdecks}
        onOpen={open}
        onStudy={(id) => setRoute({ page: 'study', id })}
        // from "All decks", cards go into the first deck until another is chosen
        onAdd={(id) => setAddingTo(id ?? decks[0]?.id ?? null)}
        reload={reload}
        notify={notify}
      />
    )
  } else if (route.page === 'study') {
    const deck = deckOf(route.id)
    content = deck && (
      <Study
        key={deck.id}
        deckId={deck.id}
        deckPath={deck.path}
        onDone={() => open(deck.id)}
        onChanged={() => void reload()}
        notify={notify}
      />
    )
  } else {
    content = <Settings appearance={appearance} onChange={setAppearance} reload={reload} notify={notify} />
  }

  return (
    <div className="shell">
      <Sidebar
        decks={decks}
        activeId={route.page === 'settings' ? undefined : route.id}
        onOpen={open}
        onOpenCard={setEditingCard}
        onSettings={() => setRoute({ page: 'settings' })}
        settingsOpen={route.page === 'settings'}
        reload={reload}
        notify={notify}
      />

      <main key={route.page + ('id' in route ? route.id : '')}>{content}</main>

      {addingTo !== null && (
        <AddCardsDialog
          decks={decks}
          deckId={addingTo}
          onAdded={() => void reload()}
          onClose={() => setAddingTo(null)}
          notify={notify}
        />
      )}

      {editingCard && (
        <CardEditor
          card={editingCard}
          decks={decks}
          notify={notify}
          onClose={() => setEditingCard(null)}
          onChanged={async () => {
            setEditingCard(null)
            await reload()
          }}
        />
      )}

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.message}
          {toast.undo && (
            <button
              className="toast-undo"
              onClick={() => {
                const undo = toast.undo!
                setToast(null)
                undo().catch((e) => notify(errorMessage(e), 'error'))
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  )
}
