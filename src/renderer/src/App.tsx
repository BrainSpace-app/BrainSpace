import { useCallback, useEffect, useRef, useState } from 'react'
import type { CardRecord, DeckInfo } from '../../shared/api'
import { useAppearance } from './appearance'
import { hasChildren, subtreeIds } from './decks'
import { AddCardsDialog } from './components/AddCardsDialog'
import { CardEditor } from './components/Cards'
import { DeleteDeckDialog, ForgetDeckDialog } from './components/DeckDialogs'
import { ImportProgressOverlay } from './components/ImportProgress'
import { HomeIcon, GearIcon, StudyIcon } from './components/Icons'
import { Sidebar } from './components/Sidebar'
import { SidebarResizer } from './components/SidebarResizer'
import { TopBar, type Crumb } from './components/TopBar'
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
  // pages visited, for back and forward
  const [history, setHistory] = useState<{ stack: Route[]; at: number }>({ stack: [{ page: 'deck', id: null }], at: 0 })
  const route = history.stack[history.at]
  const [decks, setDecks] = useState<DeckInfo[]>([])
  /** Bumped on every reload, so pages refetch their cards and statistics. */
  const [version, setVersion] = useState(0)
  const [editingCard, setEditingCard] = useState<CardRecord | null>(null)
  /** The deck the "Add cards" dialog opens with, while it is open. */
  const [addingTo, setAddingTo] = useState<number | null>(null)
  /** The deck waiting for the user to confirm deleting it. */
  const [deleting, setDeleting] = useState<DeckInfo | null>(null)
  /** The deck waiting for the user to confirm forgetting its progress. */
  const [forgetting, setForgetting] = useState<DeckInfo | null>(null)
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

  // an AI assistant changed cards through MCP: show it (a burst of changes reloads once)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.api.onDataChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => reload().catch(() => {}), 300)
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [reload])

  // the open deck was deleted: go back to the overview
  const routeId = 'id' in route ? route.id : null
  useEffect(() => {
    if (routeId !== null && decks.length > 0 && !decks.some((d) => d.id === routeId)) go({ page: 'deck', id: null })
  }, [decks, routeId])

  const go = (next: Route): void =>
    setHistory(({ stack, at }) => {
      if (JSON.stringify(stack[at]) === JSON.stringify(next)) return { stack, at }
      const kept = [...stack.slice(0, at + 1), next].slice(-100)
      return { stack: kept, at: kept.length - 1 }
    })
  const step = (by: -1 | 1): void =>
    setHistory(({ stack, at }) => ({ stack, at: Math.min(Math.max(at + by, 0), stack.length - 1) }))
  const open = (id: number | null): void => go({ page: 'deck', id })
  const toggleSidebar = (): void => setAppearance({ sidebarHidden: !appearance.sidebarHidden })

  // ⌘[ and ⌘] (and the mouse's back and forward buttons) move through the history; ⌘\ toggles the sidebar
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key === '[') step(-1)
      else if (e.key === ']') step(1)
      else if (e.key === '\\') toggleSidebar()
      else return
      e.preventDefault()
    }
    const onMouse = (e: MouseEvent): void => {
      if (e.button === 3) step(-1)
      if (e.button === 4) step(1)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  })

  /** Asks before deleting a deck that has cards or subdecks; an empty one goes right away. */
  const askDelete = (deck: DeckInfo): void => {
    if (subtreeIds(decks, deck.id).size === decks.length) return notify('The last deck cannot be deleted', 'error')
    if (deck.total === 0 && !hasChildren(decks, deck.id)) void removeDeck(deck)
    else setDeleting(deck)
  }

  const removeDeck = async (deck: DeckInfo): Promise<void> => {
    setDeleting(null)
    try {
      const token = await window.api.deleteDeck(deck.id)
      await reload()
      notify(`Deleted “${deck.name}”`, 'ok', async () => {
        await window.api.undoChange(token)
        await reload()
        open(deck.id)
      })
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }
  /** Asks before making all cards of a deck new again. */
  const askForget = (deck: DeckInfo): void => {
    if (deck.total === 0) return notify(`“${deck.name}” has no cards`)
    if (deck.total === deck.progress.new) return notify(`All cards in “${deck.name}” are new already`)
    setForgetting(deck)
  }

  const forgetDeck = async (deck: DeckInfo): Promise<void> => {
    setForgetting(null)
    try {
      const token = await window.api.forgetDeck(deck.id)
      await reload()
      if (token === null) return
      notify(`“${deck.name}” starts over: all cards are new`, 'ok', async () => {
        await window.api.undoChange(token)
        await reload()
      })
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  const deckOf = (id: number | null): DeckInfo | undefined => decks.find((d) => d.id === id)

  // where the page is: All decks › parent decks › the deck (› Study)
  const crumbs: Crumb[] = []
  if (route.page === 'settings') crumbs.push({ label: 'Settings', icon: <GearIcon /> })
  else {
    const deck = deckOf(route.id)
    const path: DeckInfo[] = []
    for (let d = deck; d; d = deckOf(d.parentId)) path.unshift(d)
    const last = route.page === 'deck' ? path.length - 1 : path.length
    crumbs.push({ label: 'All decks', icon: <HomeIcon />, onClick: last >= 0 ? () => open(null) : undefined })
    path.forEach((d, i) =>
      crumbs.push({ label: d.name, icon: d.icon ? <span className="crumb-emoji">{d.icon}</span> : undefined, onClick: i < last ? () => open(d.id) : undefined })
    )
    if (route.page === 'study') crumbs.push({ label: 'Study', icon: <StudyIcon /> })
  }

  let content = null
  if (route.page === 'deck') {
    content = (
      <Dashboard
        decks={decks}
        deckId={route.id}
        version={version}
        layout={appearance.subdecks}
        onOpen={open}
        onStudy={(id) => go({ page: 'study', id })}
        // from "All decks", cards go into the first deck until another is chosen
        onAdd={(id) => setAddingTo(id ?? decks[0]?.id ?? null)}
        onDeleteDeck={askDelete}
        onForgetDeck={askForget}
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
        deckName={deck.name}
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
        onSettings={() => go({ page: 'settings' })}
        onDeleteDeck={askDelete}
        onForgetDeck={askForget}
        settingsOpen={route.page === 'settings'}
        reload={reload}
        notify={notify}
        resizer={
          <SidebarResizer side={appearance.sidebarSide} onResize={(sidebarWidth) => setAppearance({ sidebarWidth })} />
        }
      />

      <div className="content">
        <TopBar
          crumbs={crumbs}
          canBack={history.at > 0}
          canForward={history.at < history.stack.length - 1}
          onBack={() => step(-1)}
          onForward={() => step(1)}
          onToggleSidebar={toggleSidebar}
          sidebarHidden={appearance.sidebarHidden}
        />
        <main key={route.page + ('id' in route ? route.id : '')}>{content}</main>
      </div>

      {addingTo !== null && (
        <AddCardsDialog
          decks={decks}
          deckId={addingTo}
          onAdded={() => void reload()}
          onClose={() => setAddingTo(null)}
          notify={notify}
        />
      )}

      {deleting && (
        <DeleteDeckDialog deck={deleting} decks={decks} onConfirm={() => void removeDeck(deleting)} onClose={() => setDeleting(null)} />
      )}

      {forgetting && (
        <ForgetDeckDialog deck={forgetting} onConfirm={() => void forgetDeck(forgetting)} onClose={() => setForgetting(null)} />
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

      <ImportProgressOverlay />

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
