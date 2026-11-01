import { useSyncExternalStore } from 'react'
import type { ChangePreview, ChatAttachment, ChatEvent, ChatMessage, ChatModel, Conversation } from '../../shared/chat'

// The study assistant's state in the window. It lives outside React, so conversations, drafts and running answers
// survive leaving the Assistant page. Streamed text is applied once per frame, so long answers stay responsive.

export interface Thread {
  messages: ChatMessage[]
  /** Older messages exist (the transcript loads a page at a time). */
  more: boolean
  loaded: boolean
  running: boolean
  approvals: ChangePreview[]
}

/** What the learner is writing, per conversation; key 0 for a conversation not started yet. */
export interface Draft {
  text: string
  attachments: ChatAttachment[]
}

export interface AssistantState {
  conversations: Conversation[]
  loaded: boolean
  /** The open conversation; null shows the start page. */
  activeId: number | null
  threads: Record<number, Thread>
  drafts: Record<number, Draft>
  models: ChatModel[]
  creating: boolean
  draftModel: string | null
}

const EMPTY_THREAD: Thread = { messages: [], more: false, loaded: false, running: false, approvals: [] }
export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }
const PAGE = 50

let state: AssistantState = { conversations: [], loaded: false, activeId: null, threads: {}, drafts: {}, models: [], creating: false, draftModel: null }
const listeners = new Set<() => void>()
const set = (next: Partial<AssistantState>): void => {
  state = { ...state, ...next }
  for (const l of listeners) l()
}
const thread = (id: number): Thread => state.threads[id] ?? EMPTY_THREAD
const setThread = (id: number, change: Partial<Thread> | ((t: Thread) => Partial<Thread>)): void => {
  const t = thread(id)
  set({ threads: { ...state.threads, [id]: { ...t, ...(typeof change === 'function' ? change(t) : change) } } })
}

// text deltas wait here until the next frame
const pendingText = new Map<number, { conversationId: number; text: string }>()
let frame = 0
function flushText(): void {
  frame = 0
  if (!pendingText.size) return
  const byConversation = new Map<number, Map<number, string>>()
  for (const [messageId, { conversationId, text }] of pendingText) {
    const m = byConversation.get(conversationId) ?? new Map()
    m.set(messageId, text)
    byConversation.set(conversationId, m)
  }
  pendingText.clear()
  const threads = { ...state.threads }
  for (const [id, texts] of byConversation) {
    const t = threads[id] ?? EMPTY_THREAD
    threads[id] = { ...t, messages: t.messages.map((m) => (texts.has(m.id) ? { ...m, text: m.text + texts.get(m.id)! } : m)) }
  }
  set({ threads })
}

const upsert = (messages: ChatMessage[], message: ChatMessage): ChatMessage[] => {
  const at = messages.findIndex((m) => m.id === message.id)
  if (at < 0) return [...messages, message]
  const next = messages.slice()
  next[at] = message
  return next
}

function onEvent(e: ChatEvent): void {
  switch (e.type) {
    case 'text': {
      const pending = pendingText.get(e.messageId)
      pendingText.set(e.messageId, { conversationId: e.conversationId, text: (pending?.text ?? '') + e.delta })
      frame ||= requestAnimationFrame(flushText)
      return
    }
    case 'message':
      // the saved message has the whole text: drop what waits for it
      pendingText.delete(e.message.id)
      // also before the conversation was opened: opening it keeps what arrived after its first page
      setThread(e.message.conversationId, (t) => ({ messages: upsert(t.messages, e.message) }))
      return
    case 'turn':
      flushText()
      setThread(e.conversationId, { running: e.running })
      if (!e.running && !state.models.length) void window.api.chatModels().then((models) => set({ models }))
      return
    case 'approval':
      setThread(e.preview.conversationId, (t) => ({ approvals: [...t.approvals, e.preview] }))
      return
    case 'approval_closed':
      setThread(e.conversationId, (t) => ({ approvals: t.approvals.filter((a) => a.id !== e.id) }))
      return
    case 'conversation': {
      const others = state.conversations.filter((c) => c.id !== e.conversation.id)
      set({ conversations: [e.conversation, ...others].sort((a, b) => b.updatedAt - a.updatedAt) })
      return
    }
  }
}

let started = false
/** Loads the conversations and listens for events, once. */
export function startAssistant(): void {
  if (started) return
  started = true
  window.api.onChatEvent(onEvent)
  void window.api.chatConversations().then((conversations) => set({ conversations, loaded: true }))
  void window.api.chatModels().then((models) => set({ models }))
}

export function useAssistant(): AssistantState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}

/** Opens a conversation, loading its newest messages and waiting changes the first time. */
export async function openConversation(id: number | null): Promise<void> {
  set({ activeId: id })
  if (id === null || thread(id).loaded) return
  const existing = loading.get(id)
  if (existing) return existing
  const initial = thread(id)
  const load = (async () => {
    const [page, approvals] = await Promise.all([window.api.chatMessages(id, null, PAGE), window.api.chatApprovals(id)])
    flushText()
    setThread(id, (t) => {
      // An event can update a message already present in the page while the request is in flight.
      const live = new Map(t.messages.map((m) => [m.id, m]))
      const paged = new Set(page.messages.map((m) => m.id))
      return {
        messages: [...page.messages.map((m) => live.get(m.id) ?? m), ...t.messages.filter((m) => !paged.has(m.id))].sort((a, b) => a.id - b.id),
        more: page.more,
        loaded: true,
        approvals: t.approvals !== initial.approvals ? t.approvals : approvals,
        running: t !== initial ? t.running : (state.conversations.find((c) => c.id === id)?.running ?? false)
      }
    })
  })()
  loading.set(id, load)
  try {
    await load
  } finally {
    loading.delete(id)
  }
}

const loading = new Map<number, Promise<void>>()
const sending = new Set<number>()

export async function loadOlder(id: number): Promise<void> {
  const t = thread(id)
  if (!t.more || !t.messages.length) return
  const page = await window.api.chatMessages(id, t.messages[0].id, PAGE)
  setThread(id, (now) => ({ messages: [...page.messages, ...now.messages], more: page.more }))
}

export const setDraft = (id: number, draft: Partial<Draft>): void =>
  set({ drafts: { ...state.drafts, [id]: { ...(state.drafts[id] ?? EMPTY_DRAFT), ...draft } } })

/** Where each transcript was scrolled to (null: following the newest message); not state, to keep scrolling cheap. */
const scrolls = new Map<number, number | null>()
export const savedScroll = (id: number): number | null => scrolls.get(id) ?? null
export const saveScroll = (id: number, top: number | null): void => void scrolls.set(id, top)

/** Starts a new conversation about a deck or card (its "Ask AI"); null for one about anything. */
export function askAbout(attachment: ChatAttachment | null): void {
  set({ activeId: null, drafts: { ...state.drafts, 0: { text: state.drafts[0]?.text ?? '', attachments: attachment ? [attachment] : [] } } })
}

/** Sends the draft; a new conversation is created for the start page's. The draft clears once it is saved. */
export async function send(id: number | null, text: string, attachments: ChatAttachment[]): Promise<number> {
  const key = id ?? 0
  if (sending.has(key) || (id !== null && thread(id).running)) throw new Error('Wait for the answer, or stop it first')
  sending.add(key)
  let target = id
  if (target === null) set({ creating: true })
  try {
    if (target === null) {
      const conversation = await window.api.chatCreate()
      if (state.draftModel) conversation.model = (await window.api.chatSetModel(conversation.id, state.draftModel)).model
      target = conversation.id
      // Keep the draft in the new conversation if its first request fails.
      setDraft(target, { text, attachments })
      set({ conversations: [conversation, ...state.conversations], activeId: target })
      setThread(target, { loaded: true })
    }
    scrolls.set(target, null)
    setThread(target, { running: true })
    await window.api.chatSend(target, text, attachments)
    const drafts = { ...state.drafts }
    // Preserve anything the learner typed while the send request was in flight.
    for (const draftKey of new Set([key, target])) {
      if (drafts[draftKey]?.text.trim() === text.trim() && drafts[draftKey]?.attachments === attachments) delete drafts[draftKey]
    }
    set({ drafts })
    return target
  } catch (e) {
    if (target !== null) setThread(target, { running: false })
    throw e
  } finally {
    sending.delete(key)
    if (id === null) set({ creating: false })
  }
}

export const stop = (id: number): Promise<void> => window.api.chatStop(id)
export const decide = (approvalId: string, allow: boolean): Promise<void> => window.api.chatDecide(approvalId, allow)

export async function rename(id: number, title: string): Promise<void> {
  onEvent({ type: 'conversation', conversation: await window.api.chatRename(id, title) })
}

export async function remove(id: number): Promise<void> {
  await window.api.chatDelete(id)
  const threads = { ...state.threads }
  delete threads[id]
  set({ conversations: state.conversations.filter((c) => c.id !== id), threads, activeId: state.activeId === id ? null : state.activeId })
}

export async function chooseModel(id: number, model: string | null): Promise<void> {
  onEvent({ type: 'conversation', conversation: await window.api.chatSetModel(id, model) })
}

export const chooseDraftModel = (model: string | null): void => set({ draftModel: model })
