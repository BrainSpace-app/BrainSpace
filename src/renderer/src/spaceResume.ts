import { useEffect } from 'react'
import type { DeckInfo } from '../../shared/api'
import {
  folderOfPlace,
  readSpaceResume,
  relocateSpaceResume,
  rememberPlace,
  spacesAround,
  SPACE_RESUME_SETTING,
  type SpacePlace
} from '../../shared/spaceResume'
import type { Route } from './App'
import { updateSetting } from './settings'
import type { OpenPane } from './splitView'

function placeOf(shown: Route | OpenPane | null): SpacePlace | null {
  if (shown?.page === 'note' || shown?.page === 'pdf') return { kind: shown.page, path: shown.path }
  if ((shown?.page === 'deck' || shown?.page === 'study') && shown.id !== null) return { kind: 'deck', id: shown.id }
  return null
}

export function useRememberedPlace(shown: Route | OpenPane | null, decks: readonly DeckInfo[], spaces: ReadonlySet<string>): void {
  const place = placeOf(shown)
  const around = place ? spacesAround(folderOfPlace(place, decks), spaces) : []
  const key = place && around.length ? JSON.stringify({ place, around }) : null
  useEffect(() => {
    if (!key) return
    const opened = JSON.parse(key) as { place: SpacePlace; around: string[] }
    updateSetting(SPACE_RESUME_SETTING, readSpaceResume, (now) => rememberPlace(now, opened.around, opened.place))
  }, [key])
}

export const moveRememberedPlaces = (from: string, to: string | null): void =>
  updateSetting(SPACE_RESUME_SETTING, readSpaceResume, (now) => relocateSpaceResume(now, from, to))
