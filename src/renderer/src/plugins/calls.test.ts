import { describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, Heatmap, StudySession } from '../../../shared/api'
import type { CalendarEvent } from '../../../shared/calendar'
import { pluginCallsOf } from './calls'

const session = { item: null, counts: { new: 0, learning: 0, review: 0 }, nextLearningAt: null, showQuestionWithAnswer: false } as StudySession
const heatmap = { days: [] } as unknown as Heatmap
const exam: CalendarEvent = { id: 'final', kind: 'exam', title: 'Final', date: '2027-02-03', time: '09:30', room: '', space: 'Uni/Math' }

function fakeApp(settings: Record<string, unknown> = {}) {
  return {
    mediaBase: vi.fn(() => Promise.resolve('http://127.0.0.1:1/token')),
    study: vi.fn(() => Promise.resolve(session)),
    answer: vi.fn(() => Promise.resolve({ reviewId: 7, leech: true, suspended: false })),
    heatmap: vi.fn(() => Promise.resolve(heatmap)),
    setDeckLook: vi.fn(() => Promise.resolve()),
    moveDeckToFolder: vi.fn(() => Promise.resolve()),
    saveImage: vi.fn(() => Promise.resolve('card.png')),
    openExternal: vi.fn(() => Promise.resolve()),
    noteTree: vi.fn(() => Promise.resolve([{ kind: 'folder', path: 'Uni', name: 'Uni', children: [] }])),
    saveNoteFile: vi.fn(() => Promise.resolve('Uni/sheet.pdf')),
    saveNoteImage: vi.fn(() => Promise.resolve('img.png')),
    openNoteFile: vi.fn(() => Promise.resolve()),
    settings: vi.fn(() => Promise.resolve(settings)),
    changeCalendarEvents: vi.fn(() => Promise.resolve())
  }
}

const callsWith = (settings?: Record<string, unknown>) => {
  const app = fakeApp(settings)
  return { app, calls: pluginCallsOf(app as unknown as BrainSpaceApi) }
}

describe('the calls a window module gets', () => {
  it('reach the matching function of the app with their arguments, and return its answer', async () => {
    const { app, calls } = callsWith()
    const look = { icon: '🧬', cover: null, description: 'Cells' }
    const data = new Uint8Array([1, 2])
    const file = new Blob(['pdf'])

    expect(await calls.mediaBase()).toBe('http://127.0.0.1:1/token')
    expect(await calls.study(4)).toBe(session)
    expect(app.study).toHaveBeenCalledWith(4)
    expect(await calls.answer(9, 3, 1200)).toEqual({ reviewId: 7, leech: true, suspended: false })
    expect(app.answer).toHaveBeenCalledWith(9, 3, 1200)
    expect(await calls.heatmap([1, 2])).toBe(heatmap)
    expect(app.heatmap).toHaveBeenCalledWith([1, 2])
    await calls.setDeckLook(4, look)
    expect(app.setDeckLook).toHaveBeenCalledWith(4, look)
    await calls.moveDeckToFolder(4, null)
    expect(app.moveDeckToFolder).toHaveBeenCalledWith(4, null)
    expect(await calls.saveImage('card.png', data)).toBe('card.png')
    expect(app.saveImage).toHaveBeenCalledWith('card.png', data)
    expect(await calls.noteTree()).toEqual([{ kind: 'folder', path: 'Uni', name: 'Uni', children: [] }])
    expect(await calls.saveNoteFile('Uni', 'sheet.pdf', file)).toBe('Uni/sheet.pdf')
    expect(app.saveNoteFile).toHaveBeenCalledWith('Uni', 'sheet.pdf', file)
    expect(await calls.saveNoteImage('Uni/a.md', 'image/png', 'AAAA')).toBe('img.png')
    expect(app.saveNoteImage).toHaveBeenCalledWith('Uni/a.md', 'image/png', 'AAAA')
    await calls.openNoteFile('Uni/sheet.pdf')
    expect(app.openNoteFile).toHaveBeenCalledWith('Uni/sheet.pdf')
  })

  it('open only web addresses outside the app', async () => {
    const { app, calls } = callsWith()
    await calls.openExternal('https://example.org/course?id=3')
    await calls.openExternal('http://example.org')
    expect(app.openExternal.mock.calls).toEqual([['https://example.org/course?id=3'], ['http://example.org']])
    for (const url of ['file:///etc/hosts', 'javascript:alert(1)', 'mailto:a@example.org', 'rubbish', '', 'example.org']) {
      await expect(calls.openExternal(url)).rejects.toThrow('web address (http or https)')
    }
    expect(app.openExternal).toHaveBeenCalledTimes(2)
  })

  it('give the spaces with their groups and modules, as far as a plug-in needs them', async () => {
    const space = {
      color: 'plain',
      pattern: 'none',
      groups: [
        {
          id: 'g1',
          title: 'Moodle',
          collapsed: false,
          modules: [
            { id: 'm1', kind: 'plugin', pluginId: 'moodle', blockId: 'deadlines', w: 2, collapsed: false },
            { id: 'm2', kind: 'deck', deckId: 3, w: 1, collapsed: false }
          ]
        }
      ]
    }
    const { calls } = callsWith({ spaces: { 'Uni/Math': space } })
    expect(await calls.spaces()).toEqual({
      'Uni/Math': { groups: [{ modules: [{ kind: 'plugin', pluginId: 'moodle', blockId: 'deadlines' }, { kind: 'deck' }] }] }
    })
  })

  it('give the calendar entries, and only the readable ones', async () => {
    const { calls } = callsWith({ calendar: [exam, { id: 'bad', kind: 'exam', title: 'Bad', date: '2027-02-30', time: null }] })
    expect(await calls.calendarEntries()).toEqual([exam])
  })

  it('pass a calendar change on to the app, which checks it', async () => {
    const { app, calls } = callsWith()
    const change = { upsert: [exam], remove: ['old'] }
    await calls.changeCalendarEntries(change)
    expect(app.changeCalendarEvents).toHaveBeenCalledWith(change)
  })
})
