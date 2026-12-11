# Calendar

## Goal

Students plan their whole university life in BrainSpace: one calendar for lectures, exams, deadlines, study blocks
and other appointments, on its own page in the sidebar. A subject's space shows the part of it that belongs to that
subject, with the countdown to its next exam.

## Acceptance criteria

- [ ] There is one calendar for the whole app. Its events are kept in the setting `calendar`, like the spaces: on
      this device (spaces do not sync yet, see `docs/help/sync.md`), with undo. The calendar module of a space keeps
      no events of its own any more.
- [ ] An event has a title, a day and a kind:
  - **Lecture:** a start time, a length and an optional room. It repeats every week until an end day (the end of the
    semester) or does not repeat.
  - **Exam:** an optional time and an optional room.
  - **Deadline:** a due time (default 23:59). It can be ticked off.
  - **Study block:** a start time and a length (25, 45, 60, 90 or 120 minutes). It can be ticked off.
  - **Other:** an optional time and length. It repeats weekly or does not repeat, like a lecture.
- [ ] An event can belong to a space (the subject) or to none. Events of a space take the space's color.
- [ ] **Calendar** in the sidebar, under **All Spaces**, opens the calendar page. It shows a month (the shadcn
      `Calendar`) with a marker per kind on the days that have events, and the plan of the selected day: its events
      by time, each with its kind, time range, title, room and space. A filter shows the events of one space or all.
- [ ] On the calendar page you add, edit and delete events. Deleting one day of a repeating event asks whether to
      delete only that day or the whole series. Ticking off a deadline or block of a repeating series ticks off that
      day only.
- [ ] The header of the page counts down to the next exam and names the next deadline.
- [ ] The calendar module of a space shows only the events of that space. Events added there belong to that space.
      Its countdown is to that space's next exam.
- [ ] When a space's folder is renamed or moved, its events follow it. When a space is deleted or made a plain folder
      again, its events stay in the calendar and belong to no space.
- [ ] The start page shows today's events and the next exam.
- [ ] Undo puts back an added, changed or deleted event.
- [ ] Assistants (MCP) can list the events of a date range, and add, change and delete events, also by space.
- [ ] The page and the module work in the light and the dark theme.
- [ ] The help page `docs/help/calendar.md` describes the calendar. `docs/help/spaces.md` says that the calendar
      module shows the space's part of it.
- [ ] Tests cover reading stored events, expanding weekly repeats into the days of a range (also across a change
      of year and a summer-time change), the countdown, moving a space's events with its folder, and a render test
      of adding a lecture on the page and seeing it on every week until its end day.

## Implementation notes

- Start from the branch `feat/calendar`. It already has the event helpers (`src/shared/calendar.ts`), the shadcn
  `Calendar` (`components/shadcn/calendar.tsx`, react-day-picker), the space module (`SpaceCalendar.tsx`), its MCP
  tools (`src/main/mcpSpaces.ts`) and tests. Nothing of it is released, so change its data shape freely, with no
  migration: the module becomes `{ kind: 'calendar' }`.
- Data shape: a discriminated union on `kind` in `src/shared/calendar.ts`, with `space: string | null` (the folder
  path, as `spaces` is keyed) and `repeat: { until: LocalDate } | null` on lectures and other events. Ticked-off days
  of a series and days deleted from it are lists of `LocalDate` on the series, not copies of the event.
- Keep days and times as local `YYYY-MM-DD` and `HH:MM` strings, as now, so a lecture stays at 10:00 across a
  summer-time change.
- One pure function expands the events into the occurrences of a date range. The page, the module, the start page
  and MCP all use it.
- The page: a new route `{ page: 'calendar' }` in `App.tsx`, next to `{ page: 'spaces' }`, and an entry in
  `Sidebar.tsx`. Move the agenda and the add form out of `SpaceCalendar.tsx` into components both the page and the
  module use. Use an edit dialog (`shadcn/dialog`) for the fields of the event kinds.
- Renames: hook into `relocateSpaces` in `src/shared/spaces.ts` (and its callers in `mcpSpaces.ts` and the window),
  so events move with their space.
- MCP: move the calendar tools out of the space tools into a `mcpCalendar.ts`. Add them to `src/shared/mcpTools.ts`.
- Use CSS modules, shadcn components, `theme.css` variables and `lucide-react` icons (see `AGENTS.md`).

## Out of scope

- Apple Calendar and other outside calendars (see `specs/apple-calendar.md`).
- Reminders and notifications.
- Repeats other than weekly. A week view with a time grid.
