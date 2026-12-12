// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { keepUnsaved, nextSave, noteKey, notesChangedElsewhere, notesMoved, onNotesChanged, onNotesMaybeChanged, rereadOpenNote, saveOpenNote, savedNote, setOpenNote, takeUnsaved } from './noteSession'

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
  keepUnsaved('folder\nA.md', 'newer', newer)
  keepUnsaved('folder\nA.md', 'older', older)
  expect(takeUnsaved('folder\nA.md')).toBe('newer')
})

it('keeps typing kept after a failed save with its note when the note is renamed', () => {
  keepUnsaved(noteKey('/Notes', 'Biology/A.md'), 'typed', nextSave())
  notesMoved('/Notes', 'Biology/A.md', 'Biology/B.md')
  expect(takeUnsaved(noteKey('/Notes', 'Biology/A.md'))).toBeNull()
  expect(takeUnsaved(noteKey('/Notes', 'Biology/B.md'))).toBe('typed')
})

it('keeps kept typing with every note below a moved folder, and leaves other notes and notes folders alone', () => {
  keepUnsaved(noteKey('/Notes', 'Biology/A.md'), 'a', nextSave())
  keepUnsaved(noteKey('/Notes', 'Biology/Cells/B.md'), 'b', nextSave())
  keepUnsaved(noteKey('/Notes', 'Biology 2/C.md'), 'c', nextSave())
  keepUnsaved(noteKey('/Other notes', 'Biology/A.md'), 'other', nextSave())
  notesMoved('/Notes', 'Biology', 'Courses/Bio')
  expect(takeUnsaved(noteKey('/Notes', 'Courses/Bio/A.md'))).toBe('a')
  expect(takeUnsaved(noteKey('/Notes', 'Courses/Bio/Cells/B.md'))).toBe('b')
  expect(takeUnsaved(noteKey('/Notes', 'Biology 2/C.md'))).toBe('c')
  expect(takeUnsaved(noteKey('/Other notes', 'Biology/A.md'))).toBe('other')
})

it('does not keep typing from a failed save older than what was saved before the note moved', () => {
  const older = nextSave()
  savedNote(noteKey('/Notes', 'Old.md'), nextSave())
  notesMoved('/Notes', 'Old.md', 'New.md')
  keepUnsaved(noteKey('/Notes', 'New.md'), 'older', older)
  expect(takeUnsaved(noteKey('/Notes', 'New.md'))).toBeNull()
})
