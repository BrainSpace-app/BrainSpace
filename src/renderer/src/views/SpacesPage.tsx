import { SquareDashedMousePointer } from 'lucide-react'
import type { DeckInfo } from '../../../shared/api'
import { SpaceTiles } from '../components/SpaceTiles'

/** All spaces, the favorites first. */
export function SpacesPage({
  spaces,
  decks,
  favorites,
  onOpen,
  onFavorite
}: {
  spaces: readonly string[]
  decks: DeckInfo[]
  favorites: readonly string[]
  onOpen: (path: string) => void
  onFavorite: (path: string, favorite: boolean) => void
}) {
  const sorted = [...spaces].sort(
    (a, b) => Number(favorites.includes(b)) - Number(favorites.includes(a)) || a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  )
  return (
    <div className="page wide">
      <header className="dash-header">
        <div className="dash-title">
          <h1>
            <SquareDashedMousePointer size={28} /> Spaces
          </h1>
          <p className="muted">Collections of learning material: decks, notes, slides and more. Star one to keep it at the top.</p>
        </div>
      </header>
      {sorted.length === 0 ? (
        <p className="muted">No spaces yet. Open a folder in the sidebar and choose “Make it a space”.</p>
      ) : (
        <SpaceTiles paths={sorted} decks={decks} favorites={favorites} onOpen={onOpen} onFavorite={onFavorite} />
      )}
    </div>
  )
}
