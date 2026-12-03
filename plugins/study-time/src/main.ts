import { serve } from '../../../src/shared/pluginBackend'
import { saveDays, toMarkdown, type Day, type Log } from './log'

const NOTE = 'Study time'
const handlers: Parameters<typeof serve>[0] = {}
const backend = serve(handlers)

async function readLog(): Promise<Log> {
  const settings = await backend.host<Record<string, unknown>>('settings.all')
  const log = settings.log
  return log && typeof log === 'object' && !Array.isArray(log) ? (log as Log) : {}
}

Object.assign(handlers, {
  /** What was saved for one scope, together with what the window knows of it now. */
  async save(scope: string, label: string, days: Day[]): Promise<Log[string]> {
    const log = saveDays(await readLog(), String(scope), String(label), Array.isArray(days) ? days : [])
    await backend.host('settings.set', 'log', log)
    return log[String(scope)]
  },
  /** Writes every saved time into the note "Study time" in the notes folder. */
  async saveNote(): Promise<string> {
    const text = toMarkdown(await readLog())
    const path = `${NOTE}.md`
    try {
      await backend.host('invoke', 'notes:write', path, text)
    } catch {
      await backend.host('invoke', 'notes:createNote', '', NOTE)
      await backend.host('invoke', 'notes:write', path, text)
    }
    return path
  }
})
