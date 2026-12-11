// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { keepUnsaved, nextSave, notesChangedElsewhere, onNotesChanged, onNotesMaybeChanged, rereadOpenNote, saveOpenNote, setOpenNote, takeUnsaved } from './noteSession'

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
