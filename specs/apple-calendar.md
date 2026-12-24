# Apple Calendar

## Goal

On macOS, the BrainSpace calendar and Apple Calendar show the same plan. BrainSpace's lectures, exams, deadlines and
study blocks appear in Apple Calendar (and so on the iPhone), and the student's other calendars, such as the
university's timetable, show in BrainSpace.

Needs `specs/calendar.md` first.

## Acceptance criteria

- [ ] Settings › Calendar (macOS only) has **Connect Apple Calendar**. It asks macOS for calendar access. When access
      is refused, it says so and links to System Settings › Privacy & Security › Calendars.
- [ ] **Show in Apple Calendar:** once connected, BrainSpace keeps a calendar named "BrainSpace" in Apple Calendar.
      Every BrainSpace event is there, with weekly repeats as repeating events. Adding, changing, ticking off and
      deleting in BrainSpace updates it within a few seconds, and so does an undo.
- [ ] BrainSpace is the source of truth for the "BrainSpace" calendar. A change made to it in Apple Calendar is
      overwritten at the next update. The settings say so.
- [ ] **Show from Apple Calendar:** the student picks Apple calendars, for example a subscribed university timetable.
      Their events show in the BrainSpace calendar page and on the start page, read-only, marked as from Apple
      Calendar, in that calendar's color. They are read again when the page opens and every few minutes.
- [ ] Apple events are not stored in the setting `calendar` and do not sync. Each Mac shows its own Apple calendars.
- [ ] **Disconnect** stops both directions and asks whether to remove the "BrainSpace" calendar from Apple Calendar.
- [ ] On Windows and Linux the settings section does not show.
- [ ] Tests cover the mapping between BrainSpace events and the helper's events (repeats, all-day exams, deadlines
      at 23:59) and the update logic with a fake helper. The Swift helper itself is checked by hand.
- [ ] The help page `docs/help/calendar.md` describes the connection.

## Implementation notes

- A native helper `native/calendar/main.swift` uses EventKit, built by `native/build.mjs` like `native/pdf`, with an
  Info.plist carrying `NSCalendarsFullAccessUsageDescription` (the helper list already supports `plist`). Copy it in
  `electrobun.config.ts` as `build/pdf` is, and find it with `helperPath` (`src/main/native.ts`).
- The helper speaks JSON lines on stdin/stdout: `access`, `calendars`, `events(from, to, calendarIds)`, and
  `sync(events)` for the "BrainSpace" calendar. Match events by BrainSpace's event id, kept in the Apple event's URL
  or notes, so updates change events in place and do not duplicate them.
- The main process owns the helper and the update loop. The pure mapping (BrainSpace event to Apple event and back)
  lives in `src/shared/` so it is tested in Node without `electrobun/main`.
- Keep the chosen Apple calendar ids in a setting that does not sync.

## Out of scope

- Google Calendar, Outlook and `.ics` import or export.
- Editing Apple events from inside BrainSpace.
- Windows and Linux calendars.
