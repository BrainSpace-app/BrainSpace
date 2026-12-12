import { z } from 'zod'
import { APPLE_CALENDAR_SETTING, toAppleEvent, type AppleCalendar, type AppleRequest, type AppleResult, type ExportEvent, type ImportEvent } from '../shared/appleCalendar'
import { CALENDAR_SETTING, daysBetween, isLocalDate, readCalendarEvents } from '../shared/calendar'
import type { Service } from './service'

const configSchema = z.object({
  connected: z.boolean(),
  calendarId: z.string().optional(),
  links: z.record(z.string(), z.string()),
  selected: z.array(z.string())
})
type Config = z.infer<typeof configSchema>

export type CalendarCommand =
  | { op: 'access' | 'status' }
  | { op: 'calendars'; calendarId?: string }
  | { op: 'remove'; calendarId: string; links: Record<string, string> }
  | { op: 'sync'; calendarId?: string; events: ExportEvent[]; links: Record<string, string> }
  | { op: 'events'; from: string; to: string; calendarIds: string[] }

export interface CalendarReply {
  error?: string
  access?: 'unknown' | 'granted' | 'denied'
  calendarId?: string
  links?: Record<string, string>
  events?: ImportEvent[]
  calendars?: AppleCalendar[]
}

type Helper = (command: CalendarCommand) => Promise<CalendarReply>

export class AppleCalendarController {
  private config: Config
  private pending = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  private syncError?: string
  private denied = false
  private calendars: AppleCalendar[] = []

  constructor(private readonly service: Pick<Service, 'settings' | 'setSetting'>, private readonly helper: Helper) {
    const saved = configSchema.safeParse(service.settings()[APPLE_CALENDAR_SETTING])
    this.config = saved.success ? saved.data : { connected: false, links: {}, selected: [] }
  }

  changed(): void {
    if (!this.config.connected) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.request({ op: 'refresh' }), 350)
  }

  request(request: AppleRequest): Promise<AppleResult> {
    const result = this.pending.then(async () => {
      try {
        return await this.run(request)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (request.op === 'refresh' || request.op === 'connect') this.syncError = message
        return this.result({ error: message })
      }
    })
    this.pending = result.then(() => {})
    return result
  }

  private result(extra: Partial<AppleResult> = {}): AppleResult {
    const { connected, selected } = this.config
    return { connected, selected, calendars: this.calendars, denied: this.denied, error: this.syncError, ...extra }
  }

  private save(config: Config): void {
    this.service.setSetting(APPLE_CALENDAR_SETTING, config)
    this.config = config
  }

  private async call(command: CalendarCommand): Promise<CalendarReply> {
    const reply = await this.helper(command)
    if (reply.access) this.denied = reply.access === 'denied'
    if (command.op === 'sync' && reply.calendarId && reply.links) {
      // Keep newly created identifiers even when a later event in the batch failed.
      this.save({ ...this.config, calendarId: reply.calendarId, links: reply.links })
    }
    if (reply.error) throw new Error(reply.error)
    return reply
  }

  private async run(request: AppleRequest): Promise<AppleResult> {
    if (request.op === 'disconnect') {
      const { calendarId } = this.config
      if (request.remove === true && calendarId) await this.call({ op: 'remove', calendarId, links: this.config.links })
      this.save({ ...(request.remove === true ? { links: {} } : this.config), connected: false, selected: [] })
      this.calendars = []
      this.syncError = undefined
      return this.result()
    }
    if (request.op === 'connect') {
      const { access } = await this.call({ op: 'access' })
      if (access !== 'granted') return this.result({ denied: true })
      this.save({ ...this.config, connected: true })
    }
    if (!this.config.connected) return this.result()
    if (request.op === 'events' && !this.config.selected.length) return this.result({ events: [] })

    if (request.op === 'refresh' || request.op === 'connect') {
      const stored = this.service.settings()[CALENDAR_SETTING] ?? []
      const events = readCalendarEvents(stored)
      if (!Array.isArray(stored) || stored.length !== events.length) throw new Error('Some calendar events could not be read. Apple Calendar was not updated.')
      const { links, calendarId } = this.config
      await this.call({ op: 'sync', events: events.map(toAppleEvent), links, calendarId })
      this.syncError = undefined
    }
    const { calendarId } = this.config
    const reply = await this.call({ op: 'calendars', calendarId })
    this.calendars = (reply.calendars ?? []).filter((c) => c.id !== calendarId)
    const available = new Set(this.calendars.map((c) => c.id))
    if (request.op === 'select') {
      const selected = [...new Set(request.ids.filter((id) => available.has(id)))]
      this.save({ ...this.config, selected })
    }
    if (request.op === 'events') {
      const { from, to } = request
      if (!isLocalDate(from) || !isLocalDate(to) || from > to || daysBetween(from, to) > 366) throw new Error('Choose a range of up to one year.')
      const calendarIds = this.config.selected.filter((id) => available.has(id))
      if (calendarIds.length === 0) return this.result({ events: [] })
      const { events } = await this.call({ op: 'events', from, to, calendarIds })
      return this.result({ events: events?.filter((e) => calendarIds.includes(e.calendarId)) ?? [] })
    }
    return this.result()
  }
}
