import { CALENDAR_SETTING, readCalendarEvents } from '../shared/calendar'
import { linkJoinedExams } from '../shared/exam'
import { readSpaces } from '../shared/spaces'
import type { Service } from './service'

export function keepExamLinks(service: Service): void {
  const { spaces, links } = linkJoinedExams(readSpaces(service.settings().spaces), readCalendarEvents(service.settings()[CALENDAR_SETTING]))
  if (links.length) service.setSetting('spaces', spaces)
}
