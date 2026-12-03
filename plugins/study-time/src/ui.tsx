import type { PluginUiApi } from '../../../src/shared/pluginUi'
import { StudyTime } from './StudyTime'

export function activate(api: PluginUiApi): void {
  api.register.statsBlock({
    id: 'time',
    title: 'Study time',
    render: ({ host, deckIds, heatmap }) => <StudyTime api={api} host={host} deckIds={deckIds} heatmap={heatmap} />
  })
}
