import type { Service } from './service'

const UNDO_TOOLS = { cards: 'undo_change', spaces: 'undo_space_change', calendar: 'undo_calendar_change' } as const
type UndoKind = keyof typeof UNDO_TOOLS

const kindOfChange = (service: Service, token: number): UndoKind => {
  const settings = service.rememberedSettings(token)
  if (!settings) return 'cards'
  return settings.includes('spaces') ? 'spaces' : 'calendar'
}

export function undoOnly(service: Service, wanted: UndoKind, token: number): { relocated: number } {
  if (!service.canUndo(token)) throw new Error('This change can no longer be undone')
  const kind = kindOfChange(service, token)
  if (kind !== wanted) throw new Error(`This token takes back another kind of change; use ${UNDO_TOOLS[kind]}`)
  return service.undoChange(token)
}
