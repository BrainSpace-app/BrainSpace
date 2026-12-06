import { expect, it } from 'vitest'
import { DeckFileSession } from '../deckFileSession'

const later = <T>(value: T) => {
  let resolve!: () => void
  const done = new Promise<void>((r) => (resolve = r))
  return { run: () => done.then(() => value), resolve }
}

it('imports an opened deck file once, also when the import is asked for twice at the same time', async () => {
  const session = new DeckFileSession<string>()
  const token = session.open('deck')
  const first = later('imported')
  const running = session.import(token, first.run)
  await expect(session.import(token, () => Promise.resolve('again'))).rejects.toThrow('being imported already')
  first.resolve()
  await expect(running).resolves.toBe('imported')
  await expect(session.import(token, () => Promise.resolve('again'))).rejects.toThrow('Open the deck file again')
})

it('keeps the deck file open when its import fails, so it can be tried again', async () => {
  const session = new DeckFileSession<string>()
  const token = session.open('deck')
  await expect(session.import(token, () => Promise.reject(new Error('disk full')))).rejects.toThrow('disk full')
  await expect(session.import(token, (file) => Promise.resolve(file))).resolves.toBe('deck')
})

it('refuses the token of a deck file that another one replaced', async () => {
  const session = new DeckFileSession<string>()
  const old = session.open('old')
  session.open('new')
  await expect(session.import(old, (file) => Promise.resolve(file))).rejects.toThrow('Open the deck file again')
})
