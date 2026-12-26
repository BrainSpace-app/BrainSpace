// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { keepSetAside, keepUnsaved, lookForNoteChanges, nextSave, noteKey, notesChangedElsewhere, notesMoved, onNotesChanged, onNotesMaybeChanged, onNotesWritten, rereadOpenNote, saveOpenNote, savedNote, setOpenNote, takeSetAside, takeUnsaved } from './noteSession'

let close = (): void => {}
afterEach(() => close())

it('lists the notes again and reads the open note again when notes changed behind the window’s back', () => {
  const listed = vi.fn()
  const stop = onNotesChanged(listed)
  const reread = vi.fn(() => Promise.resolve())
  close = setOpenNote({ save: () => Promise.resolve(), reread })
  notesChangedElsewhere()
  expect(listed).toHaveBeenCalledOnce()
  expect(reread).toHaveBeenCalledOnce()
  stop()
})

it('does not list the notes again when only their text changed', () => {
  const [listed, written, reread] = [vi.fn(), vi.fn(), vi.fn(() => Promise.resolve())]
  const stops = [onNotesChanged(listed), onNotesWritten(written)]
  close = setOpenNote({ save: () => Promise.resolve(), reread })
  notesChangedElsewhere(true)
  expect([listed, written, reread].map((f) => f.mock.calls.length)).toEqual([0, 1, 1])
  stops.forEach((stop) => stop())
})

it('works with no note open, and does not break when reading the open note fails', async () => {
  notesChangedElsewhere()
  close = setOpenNote({ save: () => Promise.resolve(), reread: () => Promise.reject(new Error('gone')) })
  expect(() => notesChangedElsewhere()).not.toThrow()
  await Promise.resolve()
})

it('tells what looks for new notes and folders, as a space does, when a plug-in made one', () => {
  const looked = vi.fn()
  const stop = onNotesMaybeChanged(looked, 60_000)
  notesChangedElsewhere()
  expect(looked).toHaveBeenCalledOnce()
  stop()
})

it('reads the folder only when it changed, after a failed read, and now and then', async () => {
  vi.useFakeTimers()
  const notesVersion = vi.fn(() => Promise.resolve<number | null>(1))
  ;(window as unknown as { api: object }).api = { notesVersion }
  const read = vi.fn(() => Promise.resolve(true))
  const stop = lookForNoteChanges(read)
  const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
  await pass(20_000)
  expect(notesVersion).toHaveBeenCalledTimes(5)
  expect(read).toHaveBeenCalledTimes(1)

  notesVersion.mockResolvedValue(2)
  read.mockResolvedValueOnce(false)
  await pass(4000)
  expect(read).toHaveBeenCalledTimes(2)
  await pass(4000)
  expect(read).toHaveBeenCalledTimes(3)
  await pass(4000)
  expect(read).toHaveBeenCalledTimes(3)
  await pass(60_000)
  expect(read).toHaveBeenCalledTimes(4)

  stop()
  await pass(120_000)
  expect(read).toHaveBeenCalledTimes(4)
  vi.useRealTimers()
})

it('reads every time where the folder cannot be watched', async () => {
  vi.useFakeTimers()
  const notesVersion = vi.fn(() => Promise.resolve<number | null>(null))
  ;(window as unknown as { api: object }).api = { notesVersion }
  const read = vi.fn()
  const stop = lookForNoteChanges(read)
  await vi.advanceTimersByTimeAsync(8000)
  notesVersion.mockRejectedValue(new Error('no answer'))
  await vi.advanceTimersByTimeAsync(4000)
  expect(read).toHaveBeenCalledTimes(3)
  stop()
  vi.useRealTimers()
})

it('saves and rereads every open note, one in each pane', async () => {
  const main = { save: vi.fn(() => Promise.resolve()), reread: vi.fn(() => Promise.resolve()) }
  const beside = { save: vi.fn(() => Promise.resolve()), reread: vi.fn(() => Promise.resolve()) }
  const closeMain = setOpenNote(main)
  const closeBeside = setOpenNote(beside)

  await saveOpenNote()
  await rereadOpenNote()
  expect([main.save, beside.save, main.reread, beside.reread].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1])

  closeBeside()
  await saveOpenNote()
  expect([main.save.mock.calls.length, beside.save.mock.calls.length]).toEqual([2, 1])
  closeMain()
})

it('keeps the newer of two failed saves, whichever fails last', () => {
  const older = nextSave()
  const newer = nextSave()
  keepUnsaved('folder\nA.md', { text: 'newer', base: 'newer base' }, newer)
  keepUnsaved('folder\nA.md', { text: 'older', base: 'older base' }, older)
  expect(takeUnsaved('folder\nA.md')).toEqual({ text: 'newer', base: 'newer base' })
})

it('keeps typing kept after a failed save, and the text it was made on, with its note when the note is renamed', () => {
  keepUnsaved(noteKey('/Notes', 'Biology/A.md'), { text: 'typed', base: 'text before the typing' }, nextSave())
  notesMoved('/Notes', 'Biology/A.md', 'Biology/B.md')
  expect(takeUnsaved(noteKey('/Notes', 'Biology/A.md'))).toBeNull()
  expect(takeUnsaved(noteKey('/Notes', 'Biology/B.md'))).toEqual({ text: 'typed', base: 'text before the typing' })
})

it('keeps kept typing with every note below a moved folder, and leaves other notes and notes folders alone', () => {
  keepUnsaved(noteKey('/Notes', 'Biology/A.md'), { text: 'a', base: 'base' }, nextSave())
  keepUnsaved(noteKey('/Notes', 'Biology/Cells/B.md'), { text: 'b', base: 'base' }, nextSave())
  keepUnsaved(noteKey('/Notes', 'Biology 2/C.md'), { text: 'c', base: 'base' }, nextSave())
  keepUnsaved(noteKey('/Other notes', 'Biology/A.md'), { text: 'other', base: 'base' }, nextSave())
  notesMoved('/Notes', 'Biology', 'Courses/Bio')
  expect(takeUnsaved(noteKey('/Notes', 'Courses/Bio/A.md'))).toEqual({ text: 'a', base: 'base' })
  expect(takeUnsaved(noteKey('/Notes', 'Courses/Bio/Cells/B.md'))).toEqual({ text: 'b', base: 'base' })
  expect(takeUnsaved(noteKey('/Notes', 'Biology 2/C.md'))).toEqual({ text: 'c', base: 'base' })
  expect(takeUnsaved(noteKey('/Other notes', 'Biology/A.md'))).toEqual({ text: 'other', base: 'base' })
})

it('keeps set-aside typing apart from the numbered saves, and with its note when the note is moved', () => {
  const key = noteKey('/Notes', 'Biology/A.md')
  keepSetAside(key, { text: 'one', base: 'before' })
  keepSetAside(key, { text: 'two', base: 'before' })
  savedNote(key, nextSave())
  keepUnsaved(key, { text: 'newer', base: 'after' }, nextSave())
  notesMoved('/Notes', 'Biology', 'Bio')
  expect(takeSetAside(key)).toEqual([])
  expect(takeSetAside(noteKey('/Notes', 'Bio/A.md'))).toEqual([{ text: 'one', base: 'before' }, { text: 'two', base: 'before' }])
  expect(takeSetAside(noteKey('/Notes', 'Bio/A.md'))).toEqual([])
  expect(takeUnsaved(noteKey('/Notes', 'Bio/A.md'))).toEqual({ text: 'newer', base: 'after' })
})

it('does not keep typing from a failed save older than what was saved before the note moved', () => {
  const older = nextSave()
  savedNote(noteKey('/Notes', 'Old.md'), nextSave())
  notesMoved('/Notes', 'Old.md', 'New.md')
  keepUnsaved(noteKey('/Notes', 'New.md'), { text: 'older', base: 'base' }, older)
  expect(takeUnsaved(noteKey('/Notes', 'New.md'))).toBeNull()
})
