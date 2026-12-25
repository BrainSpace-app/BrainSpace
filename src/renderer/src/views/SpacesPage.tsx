import { Plus, Search, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import type { Space } from '../../../shared/spaces'
import { SpaceTiles } from '../components/SpaceTiles'
import { Button } from '../components/shadcn/button'
import { Input } from '../components/shadcn/input'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../components/shadcn/dialog'
import styles from '../css/SpacesPage.module.css'
import { foldersIn } from '../../../shared/notes'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/shadcn/select'
import { isMobile } from '../platform'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, plural } from '../util'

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
  onCreate: (parent: string, name: string) => Promise<void>
}) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [name, setName] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [parent, setParent] = useState('')
  const [locations, setLocations] = useState<string[]>([])
  const [error, setError] = useState('')
  const open = name !== null
  useEffect(() => {
    if (!open) return
    let current = true
    window.api.noteTree().then(
      (tree) => {
        if (current) setLocations(foldersIn(tree).map((folder) => folder.path))
      },
      (reason) => { if (current) setError(errorMessage(reason)) }
    )
    return () => { current = false }
  }, [open])
  const { spaces: sharedSpaces, join } = useSharedSpaces()
  const paths = Object.keys(spaces)
  const shared = new Set(sharedSpaces.map((space) => space.path).filter((path) => path in spaces))
  const folders = [...new Set(paths.filter((path) => path.includes('/')).map((path) => path.split('/')[0]))].sort()
  const filters = [
    { id: 'all', label: `All (${paths.length})` },
    { id: 'starred', label: `Starred (${favorites.length})` },
    ...(shared.size ? [{ id: 'shared', label: `Shared (${shared.size})` }] : []),
    ...folders.map((label) => ({ id: label + '/', label }))
  ]
  const active = filters.some(({ id }) => id === filter) ? filter : 'all'
  const search = query.trim().toLowerCase()
  const visible = paths
    .filter((path) => active === 'all' || (active === 'starred' ? favorites.includes(path) : active === 'shared' ? shared.has(path) : path.startsWith(active)))
    .filter((path) => placePath(sharedSpaces, path).toLowerCase().includes(search))
    .sort((a, b) => Number(favorites.includes(b)) - Number(favorites.includes(a)) || a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>All spaces</h1>
          <p>{plural(paths.length, 'space')} · {favorites.length} starred in sidebar</p>
        </div>
        <div className={styles.headerActions}>
          {!isMobile && (
            <Button variant="outline" className={styles.create} onClick={() => join()}>
              <Users /> Join a shared space…
            </Button>
          )}
          <Button className={styles.create} onClick={() => {
            setParent(active.endsWith('/') ? active.slice(0, -1) : '')
            setName('')
            setError('')
          }}><Plus /> New space</Button>
        </div>
      </header>
      <Dialog open={open} onOpenChange={(open) => !open && !creating && setName(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New space</DialogTitle>
          <form
            className={styles.form}
            onSubmit={async (event) => {
              event.preventDefault()
              if (!name?.trim() || creating) return
              setCreating(true)
              try {
                setError('')
                await onCreate(parent, name.trim())
                setName(null)
              } catch (reason) {
                setError(errorMessage(reason))
              } finally {
                setCreating(false)
              }
            }}
          >
            <Input aria-label="Space name" placeholder="Space name" value={name ?? ''} disabled={creating} onChange={(e) => setName(e.target.value)} />
            <div className={styles.location}>
              <span>Location</span>
              <Select value={parent || '/'} onValueChange={(path) => setParent(path === '/' ? '' : path)} disabled={creating}>
                <SelectTrigger aria-label="Location"><SelectValue /></SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="/">Top level</SelectItem>
                  {locations.map((path) => <SelectItem key={path} value={path}>{placePath(sharedSpaces, path)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {error && <p role="alert" className={styles.error}>{error}</p>}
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
            <div className={styles.noMatches}>
              <span role="status">No spaces match these filters.</span>
              <Button variant="link" onClick={() => { setFilter('all'); setQuery('') }}>Clear filters</Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
