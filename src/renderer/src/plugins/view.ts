import type { PluginHostView, PluginStudiedCard } from '../../../shared/pluginUi'
import type { Route } from '../App'

const placeOf = (route: Route): Pick<PluginHostView, 'kind' | 'deckId' | 'path'> => {
  switch (route.page) {
    case 'deck':
    case 'study':
    case 'graph':
      return { kind: 'deck', deckId: route.id, path: null }
    case 'folder':
    case 'studyFolder':
    case 'graphFolder':
      return { kind: 'folder', deckId: null, path: route.path }
    case 'note':
    case 'pdf':
      return { kind: route.page, deckId: null, path: route.path }
    default:
      return { kind: 'other', deckId: null, path: null }
  }
}

export const hostView = (route: Route, space: string | null, studied: PluginStudiedCard | null): PluginHostView => ({
  ...placeOf(route),
  space,
  card: route.page === 'study' || route.page === 'studyFolder' ? studied : null
})
