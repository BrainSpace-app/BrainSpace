// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { notesChangedElsewhere, onNotesChanged, onNotesMaybeChanged, setOpenNote } from './noteSession'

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
