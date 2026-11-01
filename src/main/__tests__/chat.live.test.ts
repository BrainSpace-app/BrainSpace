import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ChatController } from '../chat'
import { Store } from '../db'
import { MediaStore } from '../media'
import { Service } from '../service'

// Opt in explicitly: uses the installed Claude's login and subscription, with disposable app data.
it.skipIf(process.env.BRAINSPACE_LIVE_CHAT !== '1')('uses the installed Claude with BrainSpace tools and resumes after restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-chat-live-'))
  const store = new Store(join(dir, 'test.db'))
  const service = new Service(store)
  const deck = service.createDeck('Integration Biology', null)
  const make = () => new ChatController({
    store, service, media: new MediaStore(join(dir, 'media')),
    loadSdk: () => import('@anthropic-ai/claude-agent-sdk/core'),
    workDir: join(dir, 'assistant'), changed: () => {},
    emit: (e) => { if (e.type === 'approval') chat.decide(e.preview.id, false) }
  })
  let chat = make()
  const turn = async (text: string) => {
    await chat.send(id, text, [{ kind: 'deck', id: deck.id, title: deck.name }])
    await expect.poll(() => chat.conversations()[0].running, { timeout: 90_000 }).toBe(false)
    expect(chat.messages(id).messages.filter((m) => m.role === 'notice')).toEqual([])
  }
  const { id } = chat.createConversation()
  try {
    await turn('Remember the word chlorophyll. Create exactly one flashcard in the attached deck: question "Which pigment absorbs light?", answer "Chlorophyll". Use BrainSpace tools to save it.')
    expect(service.decks().find((d) => d.id === deck.id)?.total).toBe(1)
    expect(chat.messages(id).messages.some((m) => m.tool?.name === 'add_cards' && m.tool.state === 'done' && m.tool.added === 1)).toBe(true)
    chat.closeAll()
    chat = make()
    await turn('What word did I ask you to remember? Answer in one sentence, then delete the card you just made using the tools. If deletion is declined, keep the card and acknowledge that.')
    expect(chat.messages(id).messages.some((m) => m.role === 'assistant' && /chlorophyll/i.test(m.text))).toBe(true)
    expect(chat.messages(id).messages.some((m) => m.tool?.name === 'delete_cards' && m.tool.state === 'denied')).toBe(true)
    expect(service.decks().find((d) => d.id === deck.id)?.total).toBe(1)
  } finally {
    chat.closeAll()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 200_000)
