import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import type { Space } from '../../../shared/spaces'
import { SpaceTiles } from '../components/SpaceTiles'
import { Button } from '../components/shadcn/button'
import { Input } from '../components/shadcn/input'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../components/shadcn/dialog'
import styles from '../css/SpacesPage.module.css'
import { plural } from '../util'

export function SpacesPage({
  spaces,
  decks,
  favorites,
  onOpen,
  onStudy,
  onFavorite,
  onCreate
}: {
  spaces: Record<string, Space>
  decks: DeckInfo[]
  favorites: readonly string[]
  onOpen: (path: string) => void
  onFavorite: (path: string, favorite: boolean) => void
  onStudy: (path: string, ids: number[]) => void
  onCreate: (name: string) => Promise<void>
}) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [name, setName] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const paths = Object.keys(spaces)
  const folders = [...new Set(paths.filter((path) => path.includes('/')).map((path) => path.split('/')[0]))].sort()
  const filters = [
    { id: 'all', label: `All (${paths.length})` },
    { id: 'starred', label: `Starred (${favorites.length})` },
    ...folders.map((label) => ({ id: label + '/', label }))
  ]
  const active = filters.some(({ id }) => id === filter) ? filter : 'all'
  const search = query.trim().toLowerCase()
  const visible = paths
    .filter((path) => active === 'all' || (active === 'starred' ? favorites.includes(path) : path.startsWith(active)))
    .filter((path) => path.toLowerCase().includes(search))
    .sort((a, b) => Number(favorites.includes(b)) - Number(favorites.includes(a)) || a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>All spaces</h1>
          <p>{plural(paths.length, 'space')} · {favorites.length} starred in sidebar</p>
        </div>
        <Button className={styles.create} onClick={() => setName('')}><Plus /> New space</Button>
      </header>
      <Dialog open={name !== null} onOpenChange={(open) => !open && !creating && setName(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New space</DialogTitle>
          <form
            className={styles.form}
            onSubmit={async (event) => {
              event.preventDefault()
              if (!name?.trim() || creating) return
              setCreating(true)
              try {
                await onCreate(name.trim())
              } finally {
                setCreating(false)
              }
            }}
          >
            <Input aria-label="Space name" placeholder="Space name" value={name ?? ''} disabled={creating} onChange={(e) => setName(e.target.value)} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={creating} onClick={() => setName(null)}>Cancel</Button>
              <Button type="submit" disabled={creating || !name?.trim()}>Create</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {paths.length === 0 ? (
        <p className="muted">Create a space or open a folder in the sidebar and choose “Make it a space”.</p>
      ) : (
        <>
          <div className={styles.toolbar}>
            <div role="group" aria-label="Filter spaces" className={styles.filters}>
              {filters.map(({ id, label }) => (
                <Button key={id} size="sm" variant={active === id ? 'default' : 'outline'} aria-pressed={active === id} onClick={() => setFilter(id)}>
                  {label}
                </Button>
              ))}
            </div>
            <label className={styles.search}>
              <Search size={16} />
              <Input type="search" aria-label="Filter spaces by name" placeholder="Filter spaces..." value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
          {visible.length ? (
            <SpaceTiles paths={visible} spaces={spaces} decks={decks} favorites={favorites} onOpen={onOpen} onStudy={onStudy} onFavorite={onFavorite} />
          ) : (
            <p role="status" className="muted">No spaces match these filters.</p>
          )}
        </>
      )}
    </div>
  )
}
