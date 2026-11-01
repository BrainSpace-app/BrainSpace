import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { CHAT_ERROR_TEXT, type ChangePreview, type ChatAttachment, type ChatMessage, type ToolInfo } from '../../../shared/chat'
import {
  EMPTY_DRAFT,
  chooseModel,
  chooseDraftModel,
  decide,
  loadOlder,
  openConversation,
  remove,
  rename,
  saveScroll,
  savedScroll,
  send,
  setDraft,
  startAssistant,
  stop,
  useAssistant
} from '../assistant'
import { ArrowUpIcon, AssistantIcon, CheckIcon, CopyIcon, PlusIcon, StopIcon } from '../components/Icons'
import { Markdown } from '../components/Markdown'
import { RowMenu, type MenuItem } from '../components/RowMenu'
import { NameForm } from '../components/ui'
import { useRun } from '../hooks'
import { errorMessage, plural, previewText, type Notify } from '../util'

// The study assistant: conversations to understand a topic, practice it and turn it into flashcards.

const STARTERS: { label: string; text: string }[] = [
  { label: 'Explain a topic', text: 'Explain ' },
  { label: 'Practice with me', text: 'Practice with me: ask me one question at a time about ' },
  { label: 'Make flashcards', text: 'Create flashcards about ' }
]
const MAKE_CARDS = 'Create flashcards about what we just discussed'

const pretty = (path: string): string => path.replace(/::/g, ' › ')

/** What a tool is doing or did, in learning terms; never its name or input. */
function toolText(tool: ToolInfo): string {
  const deck = tool.deck ? pretty(tool.deck) : null
  const n = (word: string): string => plural(tool.count ?? tool.cards?.length ?? 0, word)
  if (tool.state === 'denied') return 'Kept as it was'
  if (tool.state === 'failed') return 'This step could not be finished'
  const running = tool.state === 'running'
  switch (tool.name) {
    case 'list_decks':
      return running ? 'Looking through your decks' : 'Looked through your decks'
    case 'get_deck':
    case 'list_cards':
    case 'search_cards':
      return `${running ? 'Looking through' : 'Looked through'} ${deck ?? 'your cards'}`
    case 'get_stats':
      return running ? 'Checking your progress' : 'Checked your progress'
    case 'study_next':
      return running ? `Picking a card${deck ? ` from ${deck}` : ''}` : `Picked a card${deck ? ` from ${deck}` : ''}`
    case 'add_cards':
      if (running) return `Adding your flashcards${deck ? ` to ${deck}` : ''}`
      return `Added ${plural(tool.added ?? 0, 'card')}${deck ? ` to ${deck}` : ''}${tool.skipped ? ` · ${tool.skipped} already there` : ''}`
    case 'create_deck':
      return running ? 'Creating a deck' : `Created ${deck ?? 'a deck'}`
    case 'update_deck':
      return running ? 'Updating the deck' : `Updated ${deck ?? 'the deck'}`
    case 'delete_deck':
      return running ? 'Deleting the deck' : `Deleted ${deck ?? 'the deck'}${tool.count ? ` with ${n('card')}` : ''}`
    case 'update_card':
      return running ? 'Updating the card' : 'Updated the card'
    case 'move_cards':
      return running ? 'Moving cards' : `Moved ${n('card')}${deck ? ` to ${deck}` : ''}`
    case 'delete_cards':
      return running ? 'Deleting cards' : `Deleted ${n('card')}`
    case 'suspend_cards':
      return running ? 'Changing which cards come up' : `Changed ${n('card')}`
    case 'undo_change':
      return running ? 'Undoing the change' : 'Undid the change'
    case 'answer_card':
      return running ? 'Recording the rating' : 'Recorded the rating'
  }
}

/** Reading tools are quiet; changes stand out a little. */
const isRead = (tool: ToolInfo): boolean => ['list_decks', 'get_deck', 'list_cards', 'search_cards', 'get_stats', 'study_next'].includes(tool.name)

export function Assistant({
  decks,
  notify,
  onOpenDeck,
  onSettings,
  back,
  onClose,
  contextDeck
}: {
  onClose: () => void
  contextDeck: DeckInfo | null
  decks: DeckInfo[]
  notify: Notify
  onOpenDeck: (id: number) => void
  onSettings: () => void
  /** Back to where "Ask AI" was clicked. */
  back: { label: string; go: () => void } | null
}) {
  const state = useAssistant()
  const run = useRun(notify)
  const id = state.activeId
  const thread = id === null ? null : state.threads[id]
  const conversation = state.conversations.find((c) => c.id === id) ?? null
  const draft = state.drafts[id ?? 0] ?? EMPTY_DRAFT
  const running = !!thread?.running
  const sending = state.creating
  const [renaming, setRenaming] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const composer = useRef<HTMLTextAreaElement>(null)

  useEffect(startAssistant, [])
  useEffect(() => {
    if (id !== null) void run(() => openConversation(id))
    setRenaming(false)
  }, [id, run])
  // the composer has the focus when a conversation opens
  useEffect(() => composer.current?.focus(), [id])

  const fill = (text: string): void => {
    setDraft(id ?? 0, { text })
    requestAnimationFrame(() => {
      const box = composer.current
      if (!box) return
      box.focus()
      box.setSelectionRange(text.length, text.length)
    })
  }

  const submit = (): void => {
    const text = draft.text.trim()
    if (!text || running || sending) return
    void send(id, text, draft.attachments).catch((e) => notify(errorMessage(e), 'error'))
    composer.current?.focus()
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Escape' && running && id !== null) {
      e.preventDefault()
      void run(() => stop(id))
    }
  }

  const removeAttachment = (a: ChatAttachment): void =>
    setDraft(id ?? 0, { attachments: draft.attachments.filter((x) => !(x.kind === a.kind && x.id === a.id)) })

  const menu: MenuItem[] = conversation
    ? [
        ['Rename', () => setRenaming(true)],
        ['Delete conversation', () => void run(() => remove(conversation.id)), true]
      ]
    : []

  const messages = thread?.messages ?? []
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant' || m.role === 'user')
  const empty = id === null || (thread?.loaded && messages.length === 0)
  const cardAttached = draft.attachments.some((a) => a.kind === 'card')

  return (
    <div className="assistant">
      {showHistory && <aside className="assistant-list" aria-label="Conversations">
        <button className="with-icon primary" onClick={() => { setShowHistory(false); void openConversation(null) }}>
          <PlusIcon /> New conversation
        </button>
        <nav>
          {state.conversations.map((c) => (
            <button
              key={c.id}
              className={`assistant-item ${c.id === id ? 'active' : ''}`}
              aria-current={c.id === id ? 'page' : undefined}
              onClick={() => { setShowHistory(false); void run(() => openConversation(c.id)) }}
            >
              <span className="assistant-item-title">{c.title}</span>
              {state.threads[c.id]?.running && <span className="assistant-dot" aria-label="Answering" />}
            </button>
          ))}
          {state.loaded && state.conversations.length === 0 && <p className="muted small">Your conversations appear here.</p>}
        </nav>
      </aside>}

      <section className="assistant-main">
        <header className="assistant-header">
          <button className="companion-action" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>History</button>
          {back && (
            <button className="link" onClick={back.go}>
              ‹ Back to {back.label}
            </button>
          )}
          {renaming && conversation ? (
            <NameForm
              className="assistant-rename"
              placeholder={conversation.title}
              onSubmit={(title) => {
                setRenaming(false)
                void run(() => rename(conversation.id, title))
              }}
              onCancel={() => setRenaming(false)}
            />
          ) : (
            <h1>{conversation?.title ?? 'Study companion'}</h1>
          )}
          <button className="companion-action" title="New conversation" aria-label="New conversation" onClick={() => void openConversation(null)}><PlusIcon /></button>
          {conversation && <RowMenu items={menu} />}
          <button className="companion-action" title="Close companion" aria-label="Close study companion" onClick={onClose}>×</button>
        </header>

        {empty ? (
          <div className="assistant-empty">
            <AssistantIcon />

            <h2>{cardAttached ? "Understand this card" : contextDeck ? `Study ${contextDeck.name}` : "A little help with your studies"}</h2>
            <p className="muted">Work through a tricky idea, test your understanding, or save what you learn.</p>
            <div className="row-actions">
              {(cardAttached ? [{ label: "Explain this card", text: "Explain the attached card simply, with an example." }, { label: "Give me a hint", text: "Give me a hint for the attached card without revealing the answer." }, { label: "Quiz me", text: "Quiz me on this card, one question at a time." }] : STARTERS).map((s) => (
                <button key={s.label} onClick={() => fill(s.text)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          thread && (
            <Transcript
              key={id}
              conversationId={id!}
              messages={messages}
              more={thread.more}
              running={running}
              approvals={thread.approvals}
              decks={decks}
              notify={notify}
              onOpenDeck={onOpenDeck}
              onSettings={onSettings}
              onNew={() => void openConversation(null)}
              onDecided={() => composer.current?.focus()}
            />
          )
        )}

        <div className="assistant-composer">
          {contextDeck && !draft.attachments.length && (
            <button className="companion-context" onClick={() => setDraft(id ?? 0, { attachments: [{ kind: 'deck', id: contextDeck.id, title: contextDeck.path }] })}>
              + Use {contextDeck.name} as context
            </button>
          )}
          <div className="assistant-suggestions">
            {empty &&
              ['Explain this topic', 'Create flashcards from my notes', ...(cardAttached ? ['Help me understand this card'] : [])].map((text) => (
                <button key={text} className="chip" onClick={() => fill(text)}>
                  {text}
                </button>
              ))}
            {/* after an explanation or practice, a discreet way to keep it */}
            {!empty && !running && lastAssistant?.role === 'assistant' && (
              <button className="chip" onClick={() => fill(MAKE_CARDS)} title="Write a request to turn this into flashcards; edit it before sending">
                Make flashcards
              </button>
            )}
          </div>
          {draft.attachments.length > 0 && (
            <div className="assistant-attachments">
              {draft.attachments.map((a) => (
                <span key={`${a.kind}${a.id}`} className="chip attached">
                  {a.kind === 'deck' ? 'Deck' : 'Card'}: {a.kind === 'deck' ? pretty(a.title) : a.title}
                  <button className="chip-remove" aria-label={`Remove ${a.title}`} title="Remove" onClick={() => removeAttachment(a)}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="assistant-input">
            <textarea
              ref={composer}
              rows={2}
              aria-label="Message"
              placeholder={empty ? 'Ask a question, or say what you want to learn…' : 'Ask a follow-up…'}
              value={draft.text}
              onChange={(e) => setDraft(id ?? 0, { text: e.target.value })}
              onKeyDown={onKey}
            />
            <div className="composer-bar">
              <select className="composer-model" aria-label="Model" disabled={running || sending}
                title={running ? 'Change the model after this answer' : 'Model for the next answer'}
                value={(conversation ? conversation.model : state.draftModel) ?? ''}
                onChange={(e) => { const model = e.target.value || null; if (conversation) void run(() => chooseModel(conversation.id, model)); else chooseDraftModel(model) }}>
                <option value="">Default model</option>
                {(state.models.length ? state.models : [
                  { value: 'sonnet', displayName: 'Sonnet' }, { value: 'opus', displayName: 'Opus' }, { value: 'haiku', displayName: 'Haiku' }
                ]).map((model) => <option key={model.value} value={model.value}>{model.displayName}</option>)}
                {conversation?.model && state.models.length > 0 && !state.models.some((m) => m.value === conversation.model) && <option value={conversation.model}>{conversation.model}</option>}
              </select>
              <span className="spacer" />
              {running ? (
                <button className="composer-send" onClick={() => id !== null && void run(() => stop(id))} title="Stop the answer (Esc)" aria-label="Stop">
                  <StopIcon />
                </button>
              ) : (
                <button className="composer-send" onClick={submit} disabled={sending || !draft.text.trim()} title="Send (Enter) · new line: Shift+Enter" aria-label="Send">
                  <ArrowUpIcon />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

function Transcript({
  conversationId,
  messages,
  more,
  running,
  approvals,
  decks,
  notify,
  onOpenDeck,
  onSettings,
  onNew,
  onDecided
}: {
  conversationId: number
  messages: ChatMessage[]
  more: boolean
  running: boolean
  approvals: ChangePreview[]
  decks: DeckInfo[]
  notify: Notify
  onOpenDeck: (id: number) => void
  onSettings: () => void
  onNew: () => void
  onDecided: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [following, setFollowing] = useState(() => savedScroll(conversationId) === null)
  // set while older messages load, to keep the view where it was
  const anchor = useRef<number | null>(null)
  const run = useRun(notify)

  // back to where the learner left it, or the newest message
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const saved = savedScroll(conversationId)
    el.scrollTop = saved ?? el.scrollHeight
  }, [conversationId])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (anchor.current !== null) {
      el.scrollTop += el.scrollHeight - anchor.current
      anchor.current = null
    } else if (following) el.scrollTop = el.scrollHeight
  })

  const onScroll = (): void => {
    const el = box.current!
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    saveScroll(conversationId, atEnd ? null : el.scrollTop)
    if (atEnd !== following) setFollowing(atEnd)
    if (el.scrollTop < 200 && more && anchor.current === null) {
      anchor.current = el.scrollHeight
      void run(() => loadOlder(conversationId)).finally(() => {
        // nothing loaded: forget the anchor
        if (anchor.current !== null && box.current?.scrollHeight === anchor.current) anchor.current = null
      })
    }
  }

  const last = messages.at(-1)
  // a quiet sign of life until the first words arrive
  const waiting = running && (!last || last.role === 'user' || last.role === 'tool' || (last.role === 'assistant' && !last.text))

  return (
    <div className="assistant-transcript-wrap">
      <div className="assistant-transcript" ref={box} onScroll={onScroll} aria-live="polite" aria-busy={running}>
        {more && <p className="muted small assistant-older">Scroll up for earlier messages</p>}
        {messages.map((m) => (
          <Message key={m.id} message={m} decks={decks} notify={notify} onOpenDeck={onOpenDeck} onSettings={onSettings} onNew={onNew} />
        ))}
        {waiting && (
          <div className="assistant-responding" role="status">
            <span className="dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            Thinking…
          </div>
        )}
        {approvals.map((p) => (
          <Preview
            key={p.id}
            preview={p}
            onDecide={(allow) => {
              void run(() => decide(p.id, allow))
              onDecided()
            }}
          />
        ))}
      </div>
      {!following && (
        <button
          className="assistant-latest"
          onClick={() => {
            saveScroll(conversationId, null)
            setFollowing(true)
          }}
        >
          ↓ Latest response
        </button>
      )}
    </div>
  )
}

function Message({
  message,
  decks,
  notify,
  onOpenDeck,
  onSettings,
  onNew
}: {
  message: ChatMessage
  decks: DeckInfo[]
  notify: Notify
  onOpenDeck: (id: number) => void
  onSettings: () => void
  onNew: () => void
}) {
  const run = useRun(notify)
  const [details, setDetails] = useState(false)

  if (message.role === 'user')
    return (
      <div className="msg user">
        {message.attachments?.map((a) => (
          <span key={`${a.kind}${a.id}`} className="chip attached">
            {a.kind === 'deck' ? 'Deck' : 'Card'}: {a.kind === 'deck' ? pretty(a.title) : a.title}
          </span>
        ))}
        <div className="bubble">{message.text}</div>
      </div>
    )

  if (message.role === 'assistant')
    return (
      <div className="msg msg-assistant" data-status={message.status}>
        <div className="md">
          <Markdown text={message.text} />
        </div>
        {message.status === 'interrupted' && <p className="muted small">Stopped</p>}
        {message.text && message.status !== 'running' && <CopyButton text={message.text} />}
      </div>
    )

  if (message.role === 'notice') {
    const kind = message.error ?? 'unknown'
    return (
      <div className="msg notice" role="alert">
        <p>{CHAT_ERROR_TEXT[kind]}</p>
        {(kind === 'missing_claude' || kind === 'unsupported') && (
          <button className="link" onClick={onSettings}>
            Open Settings
          </button>
        )}
        {kind === 'resume_failed' && (
          <button className="link" onClick={onNew}>
            Start a new conversation
          </button>
        )}
      </div>
    )
  }

  const tool = message.tool
  if (!tool) return null
  const deckId = tool.deckId ?? decks.find((d) => d.path === tool.deck)?.id ?? null
  const stopped = message.status === 'interrupted'
  return (
    <div className={`msg tool ${tool.state} ${isRead(tool) ? 'quiet' : ''}`}>
      <div className="tool-line">
        {tool.state === 'running' && !stopped && <span className="spinner" aria-hidden="true" />}
        <span>{stopped ? `${toolText({ ...tool, state: 'running' })} · stopped` : toolText(tool)}</span>
        {tool.undone && <span className="muted"> · undone</span>}
        <span className="spacer" />
        {tool.state === 'done' && !isRead(tool) && deckId !== null && decks.some((d) => d.id === deckId) && (
          <button className="link" onClick={() => onOpenDeck(deckId)}>
            Open deck
          </button>
        )}
        {tool.state === 'done' && tool.undoToken !== undefined && !tool.undone && (
          <button className="link" onClick={() => void run(() => window.api.chatUndo(message.id, message.conversationId))}>
            Undo
          </button>
        )}
        {!isRead(tool) && !!tool.cards?.length && (
          <button className="link" aria-expanded={details} onClick={() => setDetails(!details)}>
            {details ? 'Hide details' : 'Details'}
          </button>
        )}
      </div>
      {details && tool.cards && (
        <ul className="tool-details">
          {tool.cards.map((c, i) => (
            <li key={i}>
              <b>{previewText(c.front)}</b>
              {c.back !== undefined && <span className="muted"> — {previewText(c.back)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="msg-actions">
      <button
        className="msg-action"
        title={copied ? 'Copied' : 'Copy answer'}
        aria-label={copied ? 'Copied' : 'Copy answer'}
        onClick={() => void window.api.copyText(text).then(() => setCopied(true), () => {})}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </div>
  )
}

/** A change to existing material, shown before it happens, with buttons named after it. */
function Preview({ preview, onDecide }: { preview: ChangePreview; onDecide: (allow: boolean) => void }) {
  // the safe choice has the focus, so a stray Enter changes nothing
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => cancel.current?.focus({ preventScroll: true }), [])
  return (
    <div className="change-preview panel" role="group" aria-label={preview.title}>
      <h3>{preview.title}</h3>
      {preview.deck && <p className="muted small">In {pretty(preview.deck)}</p>}
      {preview.cards.length > 0 && (
        <ul className="preview-cards">
          {preview.cards.map((c, i) => (
            <li key={i}>
              {c.newFront !== undefined || c.newBack !== undefined ? (
                <>
                  <div className="preview-side">
                    <span className="muted small">Now</span>
                    <b>{previewText(c.front)}</b> — {previewText(c.back)}
                  </div>
                  <div className="preview-side new">
                    <span className="muted small">After</span>
                    <b>{previewText(c.newFront ?? c.front)}</b> — {previewText(c.newBack ?? c.back)}
                  </div>
                </>
              ) : (
                <>
                  <b>{previewText(c.front)}</b> <span className="muted">— {previewText(c.back)}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {preview.details.map((d) => (
        <p key={d} className="small">
          {d}
        </p>
      ))}
      <div className="row-actions">
        <button ref={cancel} onClick={() => onDecide(false)}>
          {preview.cancelLabel}
        </button>
        <button className={preview.danger ? 'danger-solid' : 'primary'} onClick={() => onDecide(true)}>
          {preview.confirmLabel}
        </button>
      </div>
    </div>
  )
}
