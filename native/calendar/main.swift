import AppKit
import EventKit

struct Request: Decodable {
  enum Operation: String, Decodable { case status, access, calendars, events, sync, remove }
  let op: Operation
  let calendarId: String?
  let calendarIds: [String]?
  let from: String?
  let to: String?
  let events: [ExportEvent]?
  let links: [String: String]?
}

struct ExportEvent: Decodable {
  struct Weekly: Decodable {
    let until: String
    let skipped: [String]
  }
  let id: String
  let title: String
  let date: String
  let time: String?
  let minutes: Int
  let room: String
  let `repeat`: Weekly?
}

struct Problem: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

let local = Calendar(identifier: .gregorian)
func formatter(_ format: String) -> DateFormatter {
  let result = DateFormatter()
  result.locale = Locale(identifier: "en_US_POSIX")
  result.calendar = local
  result.dateFormat = format
  return result
}
let day = formatter("yyyy-MM-dd")
let clock = formatter("HH:mm")
let stamp = formatter("yyyy-MM-dd HH:mm")

func parseDay(_ value: String?) throws -> Date {
  guard let value, let date = day.date(from: value), day.string(from: date) == value else {
    throw Problem("Invalid calendar date.")
  }
  return date
}

func advance(_ date: Date, _ days: Int) -> Date {
  local.date(byAdding: .day, value: days, to: date)!
}

func access() -> String {
  let status = EKEventStore.authorizationStatus(for: .event)
  if status == .notDetermined { return "unknown" }
  if #available(macOS 14, *) { return status == .fullAccess ? "granted" : "denied" }
  return status == .denied || status == .restricted ? "denied" : "granted"
}

func describe(_ calendar: EKCalendar) -> [String: String] {
  let color = calendar.color?.usingColorSpace(.sRGB) ?? NSColor(srgbRed: 0.5, green: 0.5, blue: 0.5, alpha: 1)
  let hex = [color.redComponent, color.greenComponent, color.blueComponent]
    .map { String(format: "%02x", Int((min(1, max(0, $0)) * 255).rounded())) }.joined()
  return ["id": calendar.calendarIdentifier, "name": calendar.title, "color": "#" + hex]
}

let store = EKEventStore()

func fetch(_ calendars: [EKCalendar], from: Date, to: Date) -> [EKEvent] {
  guard !calendars.isEmpty else { return [] }
  let predicate = store.predicateForEvents(withStart: from, end: to, calendars: calendars)
  return store.events(matching: predicate)
}

func imported(_ request: Request) throws -> [[String: Any]] {
  let from = try parseDay(request.from)
  let end = advance(try parseDay(request.to), 1)
  guard from < end, end <= local.date(byAdding: .year, value: 4, to: from)! else {
    throw Problem("Apple Calendar can read up to four years at a time.")
  }
  let ids = Set(request.calendarIds ?? [])
  let calendars = store.calendars(for: .event).filter {
    ids.contains($0.calendarIdentifier) && $0.calendarIdentifier != request.calendarId
  }
  var result: [[String: Any]] = []
  for event in fetch(calendars, from: from, to: end) where event.status != .canceled {
    var start = max(event.startDate, from)
    let stop = min(end, max(event.endDate, event.startDate.addingTimeInterval(60)))
    while start < stop {
      let date = day.string(from: start)
      let next = min(stop, advance(local.startOfDay(for: start), 1))
      let minutes = Int(ceil(next.timeIntervalSince(start) / 60))
      let occurrence = event.occurrenceDate ?? event.startDate!
      let calendarId = event.calendar.calendarIdentifier
      result.append([
        "id": "\(calendarId)/\(event.calendarItemIdentifier)/\(occurrence.timeIntervalSince1970)/\(date)",
        "calendarId": calendarId, "title": event.title ?? "", "room": event.location ?? "", "date": date,
        "time": event.isAllDay ? NSNull() : clock.string(from: start) as Any,
        "minutes": event.isAllDay ? NSNull() : minutes as Any
      ])
      start = next
    }
  }
  return result
}

func eventURL(_ key: String) -> URL {
  URL(string: "brainspace://calendar/" + Data(key.utf8).base64EncodedString())!
}

// EventKit has no writable exclusion list. Split only at skipped weeks so undo can restore a series.
struct Series {
  let key: String
  let source: ExportEvent
  let start: Date
  let count: Int

  var url: URL { eventURL(key) }

  var end: Date {
    source.time == nil ? advance(start, 1) : start.addingTimeInterval(Double(source.minutes) * 60)
  }

  func matches(_ event: EKEvent) -> Bool {
    let rules = event.recurrenceRules ?? []
    let repeats = count > 1
      ? rules.count == 1 && rules[0].frequency == .weekly && rules[0].interval == 1 &&
        rules[0].recurrenceEnd?.occurrenceCount == count
      : rules.isEmpty
    return repeats && event.title == source.title && (event.location ?? "") == source.room &&
      event.startDate == start && event.endDate == end && event.isAllDay == (source.time == nil)
  }
}

func series(_ event: ExportEvent) throws -> [Series] {
  let first = try parseDay(event.date)
  let last = try parseDay(event.repeat?.until ?? event.date)
  guard first <= last, (1...1440).contains(event.minutes), !event.id.isEmpty else {
    throw Problem("Invalid event dates or duration.")
  }
  let weeks = local.dateComponents([.day], from: first, to: last).day! / 7 + 1
  let skipped = try Set((event.repeat?.skipped ?? []).compactMap { value -> Int? in
    let days = local.dateComponents([.day], from: first, to: try parseDay(value)).day!
    return days >= 0 && days % 7 == 0 && days / 7 < weeks ? days / 7 : nil
  })
  var runs: [Series] = []
  var week = 0
  for boundary in skipped.sorted() + [weeks] {
    if week < boundary {
      let date = day.string(from: advance(first, week * 7))
      let value = date + " " + (event.time ?? "00:00")
      guard let start = stamp.date(from: value), stamp.string(from: start) == value else {
        throw Problem("Invalid local time for \(event.title).")
      }
      let key = runs.isEmpty ? event.id : "week-\(week)/\(event.id)"
      runs.append(Series(key: key, source: event, start: start, count: boundary - week))
    }
    week = boundary + 1
  }
  return runs
}

func destination(_ id: String?) throws -> EKCalendar {
  if let id {
    guard let calendar = store.calendar(withIdentifier: id), calendar.allowsContentModifications else {
      throw Problem("The connected BrainSpace calendar is unavailable. Check your accounts and permissions in Apple Calendar.")
    }
    return calendar
  }
  guard let source = store.defaultCalendarForNewEvents?.source ?? store.sources.first(where: { $0.sourceType == .local }) else {
    throw Problem("Set up a writable default calendar in Apple Calendar first.")
  }
  let calendar = EKCalendar(for: .event, eventStore: store)
  calendar.title = "BrainSpace"
  calendar.source = source
  try store.saveCalendar(calendar, commit: true)
  return calendar
}

func owned(_ identifier: String?, in calendar: EKCalendar, key: String) -> EKEvent? {
  guard let identifier, let event = store.calendarItem(withIdentifier: identifier) as? EKEvent,
        event.calendar.calendarIdentifier == calendar.calendarIdentifier,
        event.url == eventURL(key) else { return nil }
  return event
}

func sync(_ request: Request, response: inout [String: Any]) throws {
  guard let events = request.events else { throw Problem("Missing events.") }
  let runs = try events.flatMap(series)
  let keys = Set(runs.map(\.key))
  guard keys.count == runs.count else { throw Problem("Duplicate event identifiers.") }
  let calendar = try destination(request.calendarId)
  response["calendarId"] = calendar.calendarIdentifier
  var links = request.links ?? [:]
  defer { response["links"] = links }
  for run in runs {
    var previous = owned(links[run.key], in: calendar, key: run.key)
    if previous == nil && request.calendarId != nil {
      let start = local.startOfDay(for: run.start)
      let found = fetch([calendar], from: start, to: advance(start, 1)).first { $0.url == run.url }
      previous = owned(found?.calendarItemIdentifier, in: calendar, key: run.key)
    }
    let event = previous ?? EKEvent(eventStore: store)
    if previous == nil || !run.matches(event) {
      if previous == nil { event.calendar = calendar }
      event.title = run.source.title
      event.location = run.source.room
      event.url = run.url
      event.isAllDay = run.source.time == nil
      event.startDate = run.start
      event.endDate = run.end
      event.recurrenceRules = run.count > 1
        ? [EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, end: EKRecurrenceEnd(occurrenceCount: run.count))]
        : nil
      try store.save(event, span: .futureEvents)
    }
    links[run.key] = event.calendarItemIdentifier
  }
  for (key, identifier) in links where !keys.contains(key) {
    if let event = owned(identifier, in: calendar, key: key) {
      try store.remove(event, span: .futureEvents)
    }
    links.removeValue(forKey: key)
  }
}

func remove(_ request: Request) throws {
  guard let id = request.calendarId, let calendar = store.calendar(withIdentifier: id) else { return }
  guard calendar.title == "BrainSpace", !calendar.isImmutable else {
    throw Problem("The BrainSpace calendar changed. Remove it manually in Apple Calendar.")
  }
  var known: [String: URL] = [:]
  for (key, identifier) in request.links ?? [:] { known[identifier] = eventURL(key) }
  // EventKit silently truncates event queries longer than four years.
  var from = Date.distantPast
  while from < Date.distantFuture {
    let end = advance(from, 4 * 365)
    let entries = fetch([calendar], from: from, to: end)
    for event in entries {
      guard let url = known[event.calendarItemIdentifier], url == event.url else {
        throw Problem("The BrainSpace calendar contains other events. Move them in Apple Calendar first.")
      }
    }
    from = end
  }
  try store.removeCalendar(calendar, commit: true)
}

var response: [String: Any] = [:]
do {
  let request = try JSONDecoder().decode(Request.self, from: Data((readLine() ?? "").utf8))
  if request.op == .access && access() != "granted" {
    if #available(macOS 14, *) {
      _ = try await store.requestFullAccessToEvents()
    } else {
      _ = try await store.requestAccess(to: .event)
    }
  }
  response["access"] = access()
  if request.op != .status && request.op != .access && access() != "granted" {
    throw Problem("Allow full access to Calendars in System Settings.")
  }
  switch request.op {
  case .status, .access: break
  case .calendars:
    response["calendars"] = store.calendars(for: .event).filter { $0.calendarIdentifier != request.calendarId }.map(describe)
  case .events: response["events"] = try imported(request)
  case .sync: try sync(request, response: &response)
  case .remove: try remove(request)
  }
} catch {
  response["access"] = access()
  response["error"] = error.localizedDescription
}
let data = try JSONSerialization.data(withJSONObject: response)
print(String(decoding: data, as: UTF8.self))
