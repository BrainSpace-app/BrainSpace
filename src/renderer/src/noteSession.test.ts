import { expect, it, vi } from 'vitest'
import { rereadOpenNote, saveOpenNote, setOpenNote } from './noteSession'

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
