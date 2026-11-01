import { beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../shared/api'
import type { ChatEvent, ChatMessage, Conversation } from '../../shared/chat'

vi.mock('react', () => ({ useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get() }))

const conversation: Conversation = { id: 1, title: 'Biology', model: null, createdAt: 1, updatedAt: 1, running: false }
const user: ChatMessage = { id: 1, conversationId: 1, role: 'user', text: 'Explain cells', status: 'done', createdAt: 1 }
const answer: ChatMessage = { id: 2, conversationId: 1, role: 'assistant', text: 'Cells', status: 'running', createdAt: 2 }
let listener: (e: ChatEvent) => void
let api: Partial<BrainSpaceApi>

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.resetModules()
  api = {
    onChatEvent: vi.fn((fn) => { listener = fn; return () => {} }),
    chatConversations: vi.fn(async () => [conversation]),
    chatModels: vi.fn(async () => []),
    chatApprovals: vi.fn(async () => []),
    chatMessages: vi.fn(async () => ({ messages: [], more: false })),
    chatCreate: vi.fn(async () => conversation),
    chatSend: vi.fn(async () => user)
  }
  vi.stubGlobal('window', { api })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
})

it('does not create duplicate conversations on repeated Send while creation is pending', async () => {
  const created = deferred<Conversation>()
  api.chatCreate = vi.fn(() => created.promise)
  const assistant = await import('./assistant')
  const sending = assistant.send(null, 'Explain cells', [])
  await expect(assistant.send(null, 'Explain cells', [])).rejects.toThrow('Wait for the answer')
  created.resolve(conversation)
  await sending
  expect(api.chatCreate).toHaveBeenCalledTimes(1)
  expect(api.chatSend).toHaveBeenCalledTimes(1)
})

it('keeps newer streamed and completed messages when history arrives late', async () => {
  const page = deferred<{ messages: ChatMessage[]; more: boolean }>()
  api.chatMessages = vi.fn(() => page.promise)
  const assistant = await import('./assistant')
  assistant.startAssistant()
  const loading = assistant.openConversation(1)
  listener({ type: 'message', message: answer })
  listener({ type: 'text', conversationId: 1, messageId: 2, delta: ' are alive.' })
  listener({ type: 'message', message: { ...answer, text: 'Cells are alive.', status: 'done' } })
  listener({ type: 'turn', conversationId: 1, running: false })
  page.resolve({ messages: [user, answer], more: false })
  await loading
  // Read the same snapshot React subscribes to without mounting a DOM.
  expect(assistant.useAssistant().threads[1]).toMatchObject({ running: false, messages: [user, { ...answer, text: 'Cells are alive.', status: 'done' }] })
})

it('preserves text typed while a send is pending and keeps failed first drafts on the new conversation', async () => {
  const sent = deferred<ChatMessage>()
  api.chatSend = vi.fn(() => sent.promise)
  const assistant = await import('./assistant')
  const attachments: [] = []
  assistant.setDraft(0, { text: 'Explain cells', attachments })
  const sending = assistant.send(null, 'Explain cells', attachments)
  await vi.waitFor(() => expect(api.chatSend).toHaveBeenCalled())
  sent.reject(new Error('Connection lost'))
  await expect(sending).rejects.toThrow('Connection lost')
  expect(assistant.useAssistant().drafts[1].text).toBe('Explain cells')
  const next = deferred<ChatMessage>()
  api.chatSend = vi.fn(() => next.promise)
  const retry = assistant.send(1, 'Explain cells', attachments)
  assistant.setDraft(1, { text: 'My next question' })
  next.resolve(user)
  await retry
  expect(assistant.useAssistant().drafts[1].text).toBe('My next question')
})
