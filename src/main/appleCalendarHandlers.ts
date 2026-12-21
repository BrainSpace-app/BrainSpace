import { Utils } from 'electrobun/main'
import { execFile } from 'node:child_process'
import type { AppleRequest } from '../shared/appleCalendar'
import { AppleCalendarController, type CalendarCommand, type CalendarReply } from './appleCalendar'
import { helperPath } from './native'
import type { Service } from './service'
import type { Handlers } from './serviceHandlers'

function calendarHelper(command: CalendarCommand): Promise<CalendarReply> {
  const path = helperPath('calendar', 'brainspace-calendar')
  if (!path) throw new Error('The Apple Calendar helper is missing. Rebuild or reinstall BrainSpace.')
  return new Promise((resolve, reject) => {
    const child = execFile(path, [], { timeout: command.op === 'access' ? 120_000 : 60_000, maxBuffer: 32 * 2 ** 20 }, (error, stdout) => {
      if (error) return reject(new Error('The Apple Calendar helper stopped. Try again.'))
      try {
        resolve(JSON.parse(stdout) as CalendarReply)
      } catch {
        reject(new Error('Unexpected response from Apple Calendar.'))
      }
    })
    child.stdin?.on('error', reject).end(JSON.stringify(command) + '\n')
  })
}

export function appleCalendarHandlers(service: Service): Handlers {
  if (process.platform !== 'darwin') return {}
  const controller = new AppleCalendarController(service, calendarHelper)
  service.onCalendarChange = () => controller.changed()
  controller.changed()
  return {
    'appleCalendar:request': (request: AppleRequest) => {
      if (request.op === 'privacy') Utils.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars')
      return controller.request(request)
    }
  }
}
