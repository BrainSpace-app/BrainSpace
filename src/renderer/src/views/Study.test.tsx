// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudySession } from '../../../shared/api'
import { Dialog, DialogContent, DialogTitle } from '../components/shadcn/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '../components/shadcn/popover'
import { Study } from './Study'

const session: StudySession = {
  item: {
    card: { id: 1, deckId: 1, deckName: 'Verbs', front: 'essere', back: 'to be', tags: '', variants: [], suspended: false, kind: 'new', due: 0, reps: 0, lapses: 0 },
    intervals: ['1m', '6m', '10m', '4d'],
    queue: 'new',
    presentation: { type: 'basic' }
  },
  counts: { new: 1, learning: 0, review: 0 },
  nextLearningAt: null,
  showQuestionWithAnswer: true
} as unknown as StudySession

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = {
    study: () => Promise.resolve(session),
    sameFront: () => Promise.resolve(null),
    getCard: () => Promise.resolve(session.item!.card),
    settings: () => Promise.resolve({}),
    setSetting: () => Promise.resolve(),
    mediaBase: () => Promise.resolve('http://127.0.0.1:1/t'),
    pluginInfo: () => Promise.resolve([]),
    onPluginsChanged: () => () => {},
    onSyncPresence: () => () => {},
    syncPresence: () => Promise.resolve(),
    syncCardVersions: () => Promise.resolve([]),
    syncCardConflict: () => Promise.resolve(null)
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('takes the space bar for itself, not for a row of the sidebar that was clicked', async () => {
  const rowKey = vi.fn()
  act(() =>
    root.render(
      <>
        <div role="treeitem" aria-selected="false" tabIndex={0} onKeyDown={rowKey}>
          Italienisch
        </div>
        <Study deckId={[1]} deckName="Verbs" onDone={vi.fn()} decks={[]} onChanged={vi.fn()} notify={vi.fn()} />
      </>
    )
  )
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(host.textContent).not.toContain('to be')
  const row = host.querySelector<HTMLElement>('[role="treeitem"]')!
  act(() => {
    row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
  })
  expect(host.textContent).toContain('to be')
  expect(rowKey).not.toHaveBeenCalled()
})

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })

it('opens the card being studied in the editor from the Edit button or the E key', async () => {
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  const dialog = () => document.querySelector('[role="dialog"]')
  expect(dialog()).toBeNull()

  const edit = host.querySelector<HTMLButtonElement>('button[aria-label="Edit card"]')!
  act(() => edit.click())
  await settle()
  expect(dialog()?.textContent).toContain('Edit card')
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('essere'), { timeout: 10_000 })

  act(() => root.render(<></>))
  act(() => root.render(<Study key="again" deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  expect(dialog()).toBeNull()
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true }))
  })
  await settle()
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('essere'), { timeout: 10_000 })
})

it('ends the session on Escape, but not while the key is still held from closing a dialog', async () => {
  const onDone = vi.fn()
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={onDone} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  const escape = (repeat: boolean): void => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat })))
  const before = host.innerHTML
  escape(true)
  await settle()
  expect(onDone).not.toHaveBeenCalled()
  expect(host.innerHTML).toBe(before)
  escape(false)
  await settle()
  expect(onDone.mock.calls.length > 0 || host.innerHTML !== before).toBe(true)
})

it('bookmarks the card being studied from the button or the M key, and keeps the answer on screen', async () => {
  let marked = false
  const study = vi.fn(() => Promise.resolve({ ...session, item: { ...session.item!, bookmarked: marked } }))
  const setBookmarked = vi.fn((_ids: number[], value: boolean) => {
    marked = value
    return Promise.resolve(7)
  })
  Object.assign((window as unknown as { api: object }).api, {
    study,
    setBookmarked,
    getCard: () => Promise.resolve({ ...session.item!.card, bookmarked: marked })
  })
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  const bookmarkButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="Bookmark"]')!
  expect(bookmarkButton().getAttribute('aria-pressed')).toBe('false')

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
  })
  expect(host.textContent).toContain('to be')

  act(() => bookmarkButton().click())
  await settle()
  expect(setBookmarked).toHaveBeenLastCalledWith([1], true)
  expect(bookmarkButton().getAttribute('aria-pressed')).toBe('true')
  expect(host.querySelector('[aria-label="Bookmarked"]')).not.toBeNull()
  // the card stays as it was: the answer still shows, and the session was not asked for again
  expect(host.textContent).toContain('to be')
  expect(study).toHaveBeenCalledTimes(1)

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }))
  })
  await settle()
  expect(setBookmarked).toHaveBeenLastCalledWith([1], false)
  expect(bookmarkButton().getAttribute('aria-pressed')).toBe('false')
  expect(host.querySelector('[aria-label="Bookmarked"]')).toBeNull()
})

it('studies a folder with its path, and says which folder holds cards back', async () => {
  const study = vi.fn(() => Promise.resolve({ ...session, limitedBy: ['School/Bio', 'School'] }))
  Object.assign((window as unknown as { api: object }).api, { study })
  act(() => root.render(<Study deckId={[1, 2]} folder="School/Bio" deckName="Bio" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  expect(study).toHaveBeenCalledWith([1, 2], 'School/Bio')
  expect(host.querySelector('.study-header')?.textContent).toContain('Held back today by the daily limits of “Bio” and “School”')
})

it('says nothing about folder limits when none holds cards back', async () => {
  Object.assign((window as unknown as { api: object }).api, { study: () => Promise.resolve(session) })
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  expect(host.querySelector('.study-header')?.textContent).not.toContain('Held back')
})

it.each([
  { name: 'typed answer', presentation: { type: 'typed', index: 0, question: 'Italian for: to be', answer: 'essere' } },
  { name: 'cloze', presentation: { type: 'cloze', index: 0, text: 'Italian for to be: {{essere}}' } }
])('lets the learner give up on a $name without typing, but not with a stray Enter', async ({ presentation }) => {
  const answer = vi.fn(() => Promise.resolve({ leech: false, suspended: false }))
  Object.assign((window as unknown as { api: object }).api, {
    study: () => Promise.resolve({ ...session, item: { ...session.item!, presentation } }),
    answer,
    appEvent: () => Promise.resolve()
  })
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  await vi.waitFor(() => expect(host.querySelector('.flashcard input')).not.toBeNull())
  const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))

  act(() => {
    host.querySelector('.flashcard input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  expect(host.textContent).not.toContain('Not right')

  act(() => button('Don’t know')?.click())
  expect(host.textContent).toContain('Not right')
  expect(host.textContent).toContain('essere')

  act(() => button('Rate Again')!.click())
  await settle()
  expect(answer).toHaveBeenCalledWith(1, 1, expect.any(Number))
})

it('takes a quick second press of the space bar after the answer shows as a double press, not as Good', async () => {
  const answer = vi.fn(() => Promise.resolve({ leech: false, suspended: false }))
  Object.assign((window as unknown as { api: object }).api, { answer, appEvent: () => Promise.resolve() })
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  const space = () =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    })

  space()
  expect(host.textContent).toContain('to be')
  now.mockReturnValue(1100)
  space()
  await settle()
  expect(answer).not.toHaveBeenCalled()

  now.mockReturnValue(2000)
  space()
  await settle()
  expect(answer).toHaveBeenCalledTimes(1)
  now.mockRestore()
})

const buttonLabelled = (label: string): HTMLButtonElement | undefined =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

async function answerOneCard(onDone: () => void): Promise<void> {
  Object.assign((window as unknown as { api: object }).api, {
    answer: vi.fn(() => Promise.resolve({ leech: false, suspended: false })),
    appEvent: () => Promise.resolve()
  })
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={onDone} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  act(() => buttonLabelled('Show answer space')!.click())
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Good'))!.click())
  await settle()
}

it('shows the summary when a session with answers is ended with End, and leaves with its Done', async () => {
  const onDone = vi.fn()
  await answerOneCard(onDone)

  act(() => buttonLabelled('End')!.click())
  expect(host.textContent).toContain('Session ended')
  expect(host.textContent).toContain('1 card left to study in “Verbs”')
  expect(host.textContent).not.toContain('Session complete')
  expect(host.querySelector('.flashcard')).toBeNull()
  expect(onDone).not.toHaveBeenCalled()

  act(() => buttonLabelled('Done')!.click())
  expect(onDone).toHaveBeenCalledTimes(1)
})

it('shows the summary on Esc after an answer, and leaves on a second Esc', async () => {
  const onDone = vi.fn()
  await answerOneCard(onDone)
  const escape = () =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })

  escape()
  expect(host.textContent).toContain('Session ended')
  expect(onDone).not.toHaveBeenCalled()
  escape()
  expect(onDone).toHaveBeenCalledTimes(1)
})

describe('the summary of a session without cards left', () => {
  const press = (key: string, repeat = false) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })))

  const finish = async (onDone: () => void, nextLearningAt: number | null = null) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    const study = vi.fn().mockResolvedValueOnce(session).mockResolvedValue({ ...session, item: null, counts: { new: 0, learning: 0, review: 0 }, nextLearningAt })
    Object.assign((window as unknown as { api: object }).api, { study })
    await answerOneCard(onDone)
    return clock
  }

  afterEach(() => vi.restoreAllMocks())

  it('closes on the first Esc', async () => {
    const onDone = vi.fn()
    await finish(onDone)
    expect(host.textContent).toContain('Session complete')
    press('Escape')
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('closes on the first click on End', async () => {
    const onDone = vi.fn()
    await finish(onDone)
    act(() => buttonLabelled('End')!.click())
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('closes on Enter, but not on the one that rated the last card', async () => {
    const onDone = vi.fn()
    const clock = await finish(onDone)
    press('Enter')
    clock.mockReturnValue(5_000)
    press('Enter', true)
    expect(onDone).not.toHaveBeenCalled()
    press('Enter')
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('stays on Enter while a learning card is about to come back', async () => {
    const onDone = vi.fn()
    const clock = await finish(onDone, 60_000)
    expect(host.textContent).toContain('Short break')
    clock.mockReturnValue(5_000)
    press('Enter')
    expect(onDone).not.toHaveBeenCalled()
  })
})

it('leaves at once when a session is ended before any answer', async () => {
  const onDone = vi.fn()
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={onDone} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()

  act(() => buttonLabelled('End')!.click())
  expect(onDone).toHaveBeenCalledTimes(1)
  expect(host.textContent).not.toContain('Session complete')
})

it('stops the time of the session when its summary shows, in the summary and the header alike', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
  await answerOneCard(vi.fn())

  clock.mockReturnValue(65_000)
  act(() => buttonLabelled('End')!.click())
  clock.mockReturnValue(200_000)
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))

  const summaryTime = [...host.querySelectorAll('dt')].find((dt) => dt.textContent === 'Time')?.nextElementSibling
  expect(summaryTime?.textContent).toBe('1:05')
  expect(host.querySelector('[role="timer"]')?.textContent).toBe('1:05')
  clock.mockRestore()
})

it('tells plug-ins once that the session ended, with its latest decks, also when the decks changed meanwhile', async () => {
  const onDone = vi.fn()
  await answerOneCard(onDone)
  const appEvent = vi.fn(() => Promise.resolve())
  Object.assign((window as unknown as { api: object }).api, { appEvent })

  act(() => root.render(<Study deckId={[1, 2]} deckName="Verbs" decks={[]} onDone={onDone} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  expect(appEvent).not.toHaveBeenCalled()

  act(() => root.render(<></>))
  expect(appEvent).toHaveBeenCalledTimes(1)
  expect(appEvent).toHaveBeenCalledWith('study.ended', { deckId: null, deckIds: [1, 2], answered: 1 })
})

describe('undo', () => {
  const press = async (key: string): Promise<void> => {
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    await settle()
  }
  const answerWith = async (label: string): Promise<void> => {
    act(() => buttonLabelled('Show answer space')!.click())
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click())
    await settle()
  }
  const start = async (undone: (reviewId: number) => boolean) => {
    const notify = vi.fn()
    const undo = vi.fn((reviewId: number) => Promise.resolve(undone(reviewId)))
    let reviewId = 40
    Object.assign((window as unknown as { api: object }).api, {
      answer: () => Promise.resolve({ reviewId: ++reviewId, leech: false, suspended: false }),
      appEvent: () => Promise.resolve(),
      undo
    })
    act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={notify} />))
    await settle()
    return { notify, undo }
  }

  it('does nothing before the first answer and keeps the shown answer on screen', async () => {
    const { notify, undo } = await start(() => true)
    act(() => buttonLabelled('Show answer space')!.click())
    await press('z')
    expect(undo).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('Nothing to undo')
    expect(host.textContent).toContain('to be')
  })

  it('takes back the answers of this session by their review, latest first', async () => {
    const { undo } = await start(() => true)
    await answerWith('Good')
    await answerWith('Again')
    await press('z')
    await press('u')
    await press('z')
    expect(undo.mock.calls).toEqual([[42], [41]])
  })

  it('says so when the card changed since, and still counts that answer', async () => {
    const { notify } = await start((reviewId) => reviewId !== 42)
    await answerWith('Good')
    await answerWith('Again')
    await press('z')
    expect(notify).toHaveBeenLastCalledWith('The card has changed since that answer, so it was not undone')
    await press('z')
    act(() => buttonLabelled('End')!.click())
    expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Again 1, Hard 0, Good 0, Easy 0')
  })
})

describe('when the next card fails to load', () => {
  const nextSession = { ...session, item: { ...session.item!, card: { ...session.item!.card, id: 2, front: 'avere', back: 'to have' } } } as unknown as StudySession
  const failure = () => Promise.reject(new Error('No connection'))
  const press = async (key: string): Promise<void> => {
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    await settle()
  }
  const start = async () => {
    const api = {
      study: vi.fn(() => Promise.resolve(session)),
      answer: vi.fn(() => Promise.resolve({ reviewId: 41, leech: false, suspended: false })),
      undo: vi.fn(() => Promise.resolve(true)),
      setSuspended: vi.fn(() => Promise.resolve(7)),
      undoChange: vi.fn(() => Promise.resolve({ relocated: 0 })),
      appEvent: () => Promise.resolve()
    }
    Object.assign((window as unknown as { api: object }).api, api)
    const props = { onDone: vi.fn(), onChanged: vi.fn(), notify: vi.fn() }
    act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} {...props} />))
    await settle()
    return { ...api, ...props }
  }
  const rateWithFailingLoad = async () => {
    const mocks = await start()
    await press(' ')
    mocks.study.mockImplementation(failure)
    await press('3')
    return mocks
  }

  it('does not rate the answered card again, and still reports the change', async () => {
    const { answer, onChanged } = await rateWithFailingLoad()
    await press('3')
    expect(answer).toHaveBeenCalledOnce()
    expect(host.querySelector('.answer')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No connection')
    expect(onChanged).toHaveBeenCalled()
  })

  it.each([
    ['the button', async () => {
      act(() => buttonLabelled('Try again')!.click())
      await settle()
    }],
    ['Enter', () => press('Enter')],
    ['space', () => press(' ')]
  ])('loads the next card again with %s', async (_name, retry) => {
    const { study, answer } = await rateWithFailingLoad()
    await retry()
    expect(buttonLabelled('Try again')).toBeTruthy()
    study.mockResolvedValue(nextSession)
    await retry()
    expect(host.textContent).toContain('avere')
    expect(host.textContent).not.toContain('to have')
    expect(buttonLabelled('Try again')).toBeUndefined()
    await press(' ')
    await press('3')
    expect(answer.mock.calls).toEqual([
      [1, 3, expect.any(Number)],
      [2, 3, expect.any(Number)]
    ])
  })

  it('keeps the card to rate again when the answer was not saved', async () => {
    const { answer, notify } = await start()
    answer.mockImplementationOnce(failure)
    await press(' ')
    await press('3')
    expect(notify).toHaveBeenCalledWith('No connection', 'error')
    expect(host.textContent).toContain('to be')
    await press('3')
    expect(answer).toHaveBeenCalledTimes(2)
  })

  it('takes back the saved answer', async () => {
    const { study, undo } = await rateWithFailingLoad()
    study.mockResolvedValue(session)
    await press('z')
    expect(undo).toHaveBeenCalledExactlyOnceWith(41)
    expect(host.textContent).toContain('essere')
    expect(buttonLabelled('Show answer space')).toBeTruthy()
  })

  it('ends the session with its summary on Esc', async () => {
    const { onDone } = await rateWithFailingLoad()
    await press('Escape')
    expect(host.textContent).toContain('Session ended')
    await press('Escape')
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('keeps a suspended card away, and brings it back with undo', async () => {
    const { study, setSuspended, undoChange, notify, onChanged } = await start()
    study.mockImplementation(failure)
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Suspend card"]')!.click())
    await settle()
    expect(setSuspended).toHaveBeenCalledOnce()
    expect(host.textContent).not.toContain('essere')
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('Card suspended'), 'ok', expect.any(Function))
    expect(onChanged).toHaveBeenCalled()
    study.mockResolvedValue(session)
    await press('z')
    expect(undoChange).toHaveBeenCalledExactlyOnceWith(7)
    expect(host.textContent).toContain('essere')
  })

  it('offers to try again when the first card fails to load', async () => {
    const study = vi.fn(failure as () => Promise<StudySession>)
    Object.assign((window as unknown as { api: object }).api, { study })
    act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
    await settle()
    study.mockResolvedValue(session)
    act(() => buttonLabelled('Try again')!.click())
    await settle()
    expect(host.textContent).toContain('essere')
  })

  it('keeps looking for a learning card without a message each time', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const study = vi.fn(() => Promise.resolve({ ...session, item: null, nextLearningAt: Date.now() + 60_000 } as unknown as StudySession))
      const notify = vi.fn()
      Object.assign((window as unknown as { api: object }).api, { study })
      act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={notify} />))
      await settle()
      study.mockImplementation(failure)
      act(() => void vi.advanceTimersByTime(10_000))
      await settle()
      expect(study).toHaveBeenCalledTimes(3)
      expect(notify).not.toHaveBeenCalled()
      expect(host.textContent).toContain('Short break')
      study.mockResolvedValue(nextSession)
      act(() => void vi.advanceTimersByTime(5_000))
      await settle()
      expect(host.textContent).toContain('avere')
    } finally {
      vi.useRealTimers()
    }
  })
})

it('leaves its keys to a shadcn dialog open over the study, and keeps them with a popover open', async () => {
  const onDone = vi.fn()
  const answer = vi.fn(() => Promise.resolve({ leech: false, suspended: false }))
  const undo = vi.fn(() => Promise.resolve(true))
  Object.assign((window as unknown as { api: object }).api, { answer, undo, appEvent: () => Promise.resolve() })
  const study = <Study deckId={1} deckName="Verbs" decks={[]} onDone={onDone} onChanged={vi.fn()} notify={vi.fn()} />
  const show = async (over: 'dialog' | 'popover' | null): Promise<void> => {
    act(() =>
      root.render(
        <>
          {study}
          <Dialog open={over === 'dialog'}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Settings</DialogTitle>
              <button role="switch" aria-checked="false">Sounds</button>
            </DialogContent>
          </Dialog>
          <Popover open={over === 'popover'}>
            <PopoverTrigger>More</PopoverTrigger>
            <PopoverContent>Details</PopoverContent>
          </Popover>
        </>
      )
    )
    await settle()
  }
  const press = async (target: EventTarget, key: string): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => void target.dispatchEvent(event))
    await settle()
    return event
  }
  await show(null)
  await press(window, ' ')
  expect(host.textContent).toContain('to be')

  await show('dialog')
  const toggle = document.querySelector('[role="switch"]')!
  for (const key of ['1', '4', 'z', 'u']) await press(toggle, key)
  expect((await press(toggle, ' ')).defaultPrevented).toBe(false)
  await press(toggle, 'Escape')
  expect(answer).not.toHaveBeenCalled()
  expect(undo).not.toHaveBeenCalled()
  expect(onDone).not.toHaveBeenCalled()

  await show('popover')
  await press(window, '3')
  expect(answer).toHaveBeenCalledExactlyOnceWith(1, 3, expect.any(Number))
})

describe('Enter on a choice card', () => {
  const choiceSession = {
    ...session,
    item: {
      ...session.item!,
      presentation: { type: 'choice', question: 'Capital of Italy?', options: [{ text: 'Rome', correct: true }, { text: 'Milan', correct: false }] }
    }
  } as unknown as StudySession

  const option = (text: string): HTMLButtonElement => buttonLabelled(text)!

  const showFocusRing = (button: HTMLButtonElement): void => {
    const matches = button.matches.bind(button)
    vi.spyOn(button, 'matches').mockImplementation((selector: string) => selector === ':focus-visible' || matches(selector))
    button.focus()
  }

  const press = (target: HTMLElement, key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => void target.dispatchEvent(event))
    return event
  }

  beforeEach(async () => {
    Object.assign((window as unknown as { api: object }).api, { study: () => Promise.resolve(choiceSession) })
    act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
    await settle()
    await vi.waitFor(() => expect(option('Rome')).toBeTruthy(), { timeout: 10_000 })
  })

  const clickRome = (): void => {
    const rome = option('Rome')
    act(() => {
      rome.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      showFocusRing(rome)
      rome.click()
    })
  }

  it('checks the answer that was clicked instead of pressing it again', async () => {
    clickRome()
    expect(press(option('Rome'), 'Enter').defaultPrevented).toBe(true)
    await settle()
    expect(host.textContent).toContain('to be')
  })

  it('still presses an answer that was reached with Tab, also after a click', async () => {
    clickRome()
    press(option('Rome'), 'Tab')
    showFocusRing(option('Milan'))
    expect(press(option('Milan'), 'Enter').defaultPrevented).toBe(false)
    await settle()
    expect(host.textContent).not.toContain('to be')
  })
})

describe('Don’t know', () => {
  const pairs = [{ left: 'libro', right: 'book' }, { left: 'casa', right: 'house' }]
  const options = [{ text: 'Rome', correct: true }, ...['Milan', 'Turin', 'Genoa'].map((text) => ({ text, correct: false }))]

  it.each([
    { type: 'choice', question: 'Capital of Italy?', options },
    { type: 'matching', prompt: 'Match', pairs },
    { type: 'ordering', prompt: 'Order', steps: ['one', 'two', 'three'] }
  ])('shows the answer of a $type card and counts as not right', async (presentation) => {
    const asked = { ...session, item: { ...session.item!, presentation } } as unknown as StudySession
    Object.assign((window as unknown as { api: object }).api, { study: () => Promise.resolve(asked) })
    act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
    await settle()
    await vi.waitFor(() => expect(buttonLabelled('Don’t know')).toBeTruthy(), { timeout: 10_000 })
    act(() => buttonLabelled('Don’t know')!.click())
    await settle()
    expect(host.textContent).toContain('Not right')
    expect(host.textContent).toContain('to be')
    expect(host.textContent).toContain('Rate Again')
    if (presentation.type === 'ordering') expect([...host.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['1.one', '2.two', '3.three'])
  })
})

it('goes to the next empty gap of a cloze on Enter, and checks once every gap is filled in', async () => {
  const cloze = { ...session, item: { ...session.item!, presentation: { type: 'cloze', text: '{{Rome}} is in {{Italy}}, {{Paris}} in France' } } } as unknown as StudySession
  Object.assign((window as unknown as { api: object }).api, { study: () => Promise.resolve(cloze) })
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  const gap = (n: number): HTMLInputElement => host.querySelector<HTMLInputElement>(`input[aria-label="Gap ${n}"]`)!
  await vi.waitFor(() => expect(gap(1)).toBeTruthy(), { timeout: 10_000 })
  const fill = (n: number, text: string): void =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(gap(n), text)
      gap(n).dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = (target: EventTarget): void => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))

  fill(2, 'Italy')
  enter(gap(2))
  expect(document.activeElement).toBe(gap(3))
  fill(3, 'Paris')
  enter(gap(3))
  expect(document.activeElement).toBe(gap(1))
  gap(1).blur()
  enter(window)
  expect(document.activeElement).toBe(gap(1))
  expect(host.textContent).not.toContain('Right')

  fill(1, 'Rome')
  enter(gap(1))
  await settle()
  expect(host.textContent).toContain('Right')
})

it('reports the card, whether its answer is shown, and that the session is over', async () => {
  const onCard = vi.fn()
  const study = vi.fn(() => Promise.resolve(session))
  ;(window.api as unknown as { study: typeof study }).study = study
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onCard={onCard} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  expect(onCard).toHaveBeenLastCalledWith({ id: 1, answerShown: false, reversed: false })

  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' })))
  expect(onCard).toHaveBeenLastCalledWith({ id: 1, answerShown: true, reversed: false })

  act(() => root.render(<></>))
  expect(onCard).toHaveBeenLastCalledWith(null)
})

it('says when a card is asked with its sides swapped', async () => {
  const onCard = vi.fn()
  const swapped = { ...session, item: { ...session.item!, presentation: { type: 'reversed', index: 0 } } } as unknown as StudySession
  ;(window.api as unknown as { study: () => Promise<StudySession> }).study = () => Promise.resolve(swapped)
  act(() => root.render(<Study deckId={1} deckName="Verbs" decks={[]} onDone={vi.fn()} onCard={onCard} onChanged={vi.fn()} notify={vi.fn()} />))
  await settle()
  expect(onCard).toHaveBeenLastCalledWith({ id: 1, answerShown: false, reversed: true })
})
