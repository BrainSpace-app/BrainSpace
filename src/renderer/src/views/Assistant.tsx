import { defaultModelFor, providerKind } from '../../../shared/ai'
import { useAiSettings } from '../settings'
import styles from '@/css/Assistant.module.css'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowUpIcon, CheckIcon, ChevronRightIcon, CopyIcon, EllipsisIcon, HistoryIcon, LayersIcon, LightbulbIcon, MessageCircleQuestionIcon, PanelRightCloseIcon, PlusIcon, TriangleAlertIcon, XIcon, type LucideIcon } from 'lucide-react'
import { useStickToBottomContext } from 'use-stick-to-bottom'
import { Conversation, ConversationContent, ConversationScrollButton } from '@/components/ai-elements/conversation'
import { Message as ChatBubble, MessageAction, MessageActions, MessageContent } from '@/components/ai-elements/message'
import { PromptInputSelectTrigger, PromptInputSubmit, PromptInputTools } from '@/components/ai-elements/prompt-input'
import { Tool, ToolContent, ToolDetailsTrigger, ToolHeader } from '@/components/ai-elements/tool'
import { Alert, AlertDescription } from '@/components/shadcn/alert'
import { Button } from '@/components/shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/shadcn/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/shadcn/select'

import type { DeckInfo } from '../../../shared/api'
import { CHAT_ERROR_TEXT, isChatFile, type ChangePreview, type ChatMessage, type ChatModel, type ToolInfo } from '../../../shared/chat'
import {
  EMPTY_DRAFT,
  chooseModel,
  chooseDraftModel,
  loadOlder,
  openConversation,
  remove,
  rename,
  saveScroll,
  savedScroll,
  send,
  setDraft,
  refreshModels,
  startAssistant,
  useAssistant
} from '../assistant'
import { displayPath } from '../decks'
import { AssistantIcon } from '../components/Icons'
import { AttachmentLabel, ChatComposer, attachmentChip } from '../components/ChatComposer'
import { Markdown } from '../components/Markdown'
import { NameForm } from '../components/ui'
import { onTitleBarMouseDown } from '../components/TopBar'
import { useCopy, useRun } from '../hooks'
import { errorMessage, plural, previewText, type Notify } from '../util'

type Starter = { icon: LucideIcon; label: string; hint: string; text: string }
const STARTERS: Starter[] = [
  { icon: LightbulbIcon, label: 'Explain a topic', hint: 'Get a clear explanation with examples', text: 'Explain ' },
  { icon: MessageCircleQuestionIcon, label: 'Practice with me', hint: 'Answer one question at a time', text: 'Practice with me: ask me one question at a time about ' },
  { icon: LayersIcon, label: 'Make flashcards', hint: 'Turn what you are learning into cards', text: 'Create flashcards about ' }
]
const CARD_STARTERS: Starter[] = [
  { icon: LightbulbIcon, label: 'Explain this card', hint: 'Simply, with an example', text: 'Explain the attached card simply, with an example.' },
  { icon: MessageCircleQuestionIcon, label: 'Give me a hint', hint: 'Without revealing the answer', text: 'Give me a hint for the attached card without revealing the answer.' },
  { icon: LayersIcon, label: 'Quiz me', hint: 'One question at a time', text: 'Quiz me on this card, one question at a time.' }
]
const MAKE_CARDS = 'Create flashcards about what we just discussed'
const FALLBACK_MODELS: ChatModel[] = [
  { value: 'sonnet', displayName: 'Sonnet' },
  { value: 'opus', displayName: 'Opus' },
  { value: 'haiku', displayName: 'Haiku' }
]

function toolText(tool: ToolInfo): string {
  const deck = tool.deck ? displayPath(tool.deck) : null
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
    case 'get_card':
    case 'card_history':
      return running ? 'Looking at a card' : 'Looked at a card'
    case 'similar_cards':
      return running ? 'Looking for similar cards' : `Found ${n('similar card')}`
    case 'find_duplicates':
      return running ? 'Looking for duplicates' : tool.count ? `Found ${plural(tool.count, 'pair')} that say almost the same` : 'Found no duplicates'
    case 'problem_cards':
      return running ? 'Looking for the cards you forget' : `Found ${n('card')} you often forget`
    case 'tag_cards':
      return running ? 'Changing tags' : `Changed the tags of ${n('card')}`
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
    case 'update_card': {
      // which card, so a row of changes can be followed
      const front = tool.cards?.[0] ? previewText(tool.cards[0].front) : ''
      const which = front ? `“${front.length > 40 ? `${front.slice(0, 39)}…` : front}”` : 'the card'
      return running ? `Updating ${which}` : `Updated ${which}`
    }
    case 'update_cards':
      if (running) return `Updating ${n('card')}${deck ? ` in ${deck}` : ''}`
      return `Updated ${n('card')}${deck ? ` in ${deck}` : ''}${tool.failures?.length ? ` · ${tool.failures.length} not` : ''}`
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

const isRead = (tool: ToolInfo): boolean =>
  ['list_decks', 'get_deck', 'list_cards', 'search_cards', 'get_card', 'similar_cards', 'find_duplicates', 'problem_cards', 'card_history', 'get_stats', 'study_next'].includes(tool.name)

// Radix Select has no empty value, so "use the default" needs a name of its own.
const DEFAULT_MODEL = 'default'

export function Assistant({
  decks,
  notify,
  onOpenDeck,
  onSettings,
  onClose,
  contextDeck,
  windowControls
}: {
  onClose: () => void
  /** The window buttons, where the header is the window's title bar (Linux): it then also moves the window. */
  windowControls?: ReactNode
  contextDeck: DeckInfo | null
  decks: DeckInfo[]
  notify: Notify
  onOpenDeck: (id: number) => void
  onSettings: () => void
}) {
  const ai = useAiSettings()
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
    if ((!text && !draft.attachments.some(isChatFile)) || running || sending || draft.pendingFiles) return
    void send(id, text, draft.attachments).catch((e) => notify(errorMessage(e), 'error'))
    composer.current?.focus()
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape' && running && id !== null) {
      e.preventDefault()
      void run(() => window.api.chatStop(id))
    }
  }

  const messages = thread?.messages ?? []
  const lastSpoken = messages.findLast((m) => m.role === 'assistant' || m.role === 'user')
  const empty = id === null || (thread?.loaded && messages.length === 0)
  const cardAttached = draft.attachments.some((a) => a.kind === 'card')
  const models = state.models.length ? state.models.filter((m) => m.value !== DEFAULT_MODEL) : providerKind(ai) === 'claude' ? FALLBACK_MODELS : []
  const selectedModel = (conversation ? conversation.model : state.draftModel) ?? DEFAULT_MODEL
  const configuredDefault = defaultModelFor(ai)
  const defaultModelName = configuredDefault ? `Default (${models.find((m) => m.value === configuredDefault)?.displayName ?? configuredDefault})` : state.models.find((m) => m.value === DEFAULT_MODEL)?.displayName ?? (providerKind(ai) === 'codex' ? 'Codex default' : 'Default model')
  const starters = cardAttached ? CARD_STARTERS : STARTERS

  return (
    <div className={`chat-ui ${styles.root}`}>
      {showHistory && <aside className={styles.history} aria-label="Conversations">
        <Button variant="outline" size="sm" className={styles.newConversation} onClick={() => { setShowHistory(false); void openConversation(null) }}>
          <PlusIcon /> New conversation
        </Button>
        <nav className={styles.historyList}>
          {state.conversations.map((c) => (
            <Button
              key={c.id}
              variant="ghost"
              className={`${styles.historyItem} ${c.id === id ? styles.activeHistoryItem : ''}`}
              aria-current={c.id === id ? 'page' : undefined}
              onClick={() => { setShowHistory(false); void run(() => openConversation(c.id)) }}
            >
              <span className={styles.conversationTitle}>{c.title}</span>
              {state.threads[c.id]?.running && <span className={styles.runningIndicator} aria-label="Answering" />}
            </Button>
          ))}
          {state.loaded && state.conversations.length === 0 && <p className={styles.emptyHistory}>Your conversations appear here.</p>}
        </nav>
      </aside>}

      <section className={styles.main}>
        <header className={`${styles.header} ${windowControls ? styles.titleBar : ''}`} onMouseDown={windowControls ? onTitleBarMouseDown : undefined}>
          <Button variant="ghost" size="icon-sm" className={styles.iconButton} title="History" aria-label="History" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}><HistoryIcon /></Button>
          {renaming && conversation ? (
            <NameForm
              className={styles.renameForm}
              placeholder={conversation.title}
              onSubmit={(title) => {
                setRenaming(false)
                void run(() => rename(conversation.id, title))
              }}
              onCancel={() => setRenaming(false)}
            />
          ) : (
            <h1 className={styles.title}>{conversation?.title ?? 'Study companion'}</h1>
          )}
          <Button variant="ghost" size="icon-sm" className={styles.iconButton} title="New conversation" aria-label="New conversation" onClick={() => void openConversation(null)}><PlusIcon /></Button>
          {conversation && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className={styles.iconButton} aria-label="Conversation actions"><EllipsisIcon /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => void run(() => remove(conversation.id))}>Delete conversation</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button variant="ghost" size="icon-sm" className={styles.iconButton} title="Close companion" aria-label="Close study companion" onClick={onClose}>{windowControls ? <PanelRightCloseIcon /> : <XIcon />}</Button>
          {windowControls}
        </header>

        {empty ? (
          <div className={styles.welcome}>
            <span className={styles.welcomeIcon}><AssistantIcon /></span>
            <h2 className={styles.welcomeTitle}>{cardAttached ? 'Understand this card' : contextDeck ? `Study ${contextDeck.name}` : 'A little help with your studies'}</h2>
            <p className={styles.welcomeDescription}>Work through a tricky idea, test your understanding, or save what you learn.</p>
            <div className={styles.starters}>
              {starters.map((s) => (
                <Button key={s.label} variant="ghost" className={styles.starter} onClick={() => fill(s.text)}>
                  <span className={styles.starterIcon}><s.icon /></span>
                  <span className={styles.starterText}>
                    <span className={styles.starterLabel}>{s.label}</span>
                    <span className={styles.starterHint}>{s.hint}</span>
                  </span>
                  <ChevronRightIcon className={styles.starterArrow} />
                </Button>
              ))}
            </div>
          </div>
        ) : (
          thread && (
            <Conversation key={id} className={styles.conversation} initial={savedScroll(id) === null ? 'instant' : false} aria-busy={running}>
              <Transcript
                conversationId={id}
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
              <ConversationScrollButton className={styles.scrollButton} aria-label="Latest response" title="Latest response" />
            </Conversation>
          )
        )}

        <div className={styles.composerArea}>
          {contextDeck && !draft.attachments.length && (
            <Button variant="ghost" size="sm" className={styles.contextButton} onClick={() => setDraft(id ?? 0, { attachments: [{ kind: 'deck', id: contextDeck.id, title: contextDeck.path }] })}>
              <PlusIcon /> Use {contextDeck.name} as context
            </Button>
          )}
          {/* after an explanation or practice, a discreet way to keep it */}
          {!empty && !running && lastSpoken?.role === 'assistant' && (
            <Button variant="outline" size="sm" className={styles.flashcardsButton} onClick={() => fill(MAKE_CARDS)} title="Write a request to turn this into flashcards; edit it before sending">
              Make flashcards
            </Button>
          )}
          <ChatComposer draftId={id ?? 0} text={draft.text} attachments={draft.attachments} decks={decks}
            composer={composer} placeholder={`${empty ? 'Ask a question' : 'Ask a follow-up'} · @ for decks and cards`} onKeyDown={onKey} onSubmit={submit} notify={notify}>
            <PromptInputTools className={styles.composerTools}>
              {providerKind(ai) === 'claude' || providerKind(ai) === 'codex' ? <Select
                disabled={running || sending}
                onOpenChange={(open) => { if (open && providerKind(ai) === 'codex') void run(refreshModels) }}
                value={selectedModel}
                onValueChange={(value) => {
                  const model = value === DEFAULT_MODEL ? null : value
                  if (conversation) void run(() => chooseModel(conversation.id, model))
                  else chooseDraftModel(model)
                }}
              >
                <PromptInputSelectTrigger size="sm" className={styles.modelTrigger} aria-label="Model" title={running ? 'Change the model after this answer' : 'Model for the next answer'}>
                  <SelectValue />
                </PromptInputSelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_MODEL}>{defaultModelName}</SelectItem>
                  {models.map((model) => <SelectItem key={model.value} value={model.value}>{model.displayName}</SelectItem>)}
                  {selectedModel !== DEFAULT_MODEL && !models.some((m) => m.value === selectedModel) && <SelectItem value={selectedModel}>{selectedModel}</SelectItem>}
                </SelectContent>
              </Select> : <span className="muted small">{ai.providers.find((p) => p.id === ai.active)?.model ?? 'Codex'}</span>}
              {running ? (
                <PromptInputSubmit className={styles.stopButton} status="streaming" onStop={() => id !== null && void run(() => window.api.chatStop(id))} title="Stop the answer (Esc)" />
              ) : (
                <PromptInputSubmit className={styles.sendButton} status={sending ? 'submitted' : 'ready'} disabled={sending || !!draft.pendingFiles || (!draft.text.trim() && !draft.attachments.some(isChatFile))} title="Send (Enter) · new line: Shift+Enter" aria-label="Send">
                  {sending ? undefined : <ArrowUpIcon />}
                </PromptInputSubmit>
              )}
            </PromptInputTools>
          </ChatComposer>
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
  const { scrollRef, stopScroll } = useStickToBottomContext()
  // set while older messages load, to keep the view where it was
  const anchor = useRef<number | null>(null)
  const run = useRun(notify)

  // back to where the learner left it; otherwise Conversation starts at the newest message
  useLayoutEffect(() => {
    const saved = savedScroll(conversationId)
    if (saved === null || !scrollRef.current) return
    stopScroll()
    scrollRef.current.scrollTop = saved
  }, [conversationId, scrollRef, stopScroll])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || anchor.current === null) return
    el.scrollTop += el.scrollHeight - anchor.current
    anchor.current = null
  })

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = (): void => {
      const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      saveScroll(conversationId, atEnd ? null : el.scrollTop)
      if (el.scrollTop < 200 && more && anchor.current === null) {
        anchor.current = el.scrollHeight
        void run(() => loadOlder(conversationId)).finally(() => {
          if (anchor.current !== null && el.scrollHeight === anchor.current) anchor.current = null
        })
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [conversationId, more, run, scrollRef])

  const last = messages.at(-1)
  const waiting = running && (!last || last.role === 'user' || last.role === 'tool' || (last.role === 'assistant' && !last.text))

  return (
    <ConversationContent className={styles.transcript}>
      {more && <p className={styles.earlierMessages}>Scroll up for earlier messages</p>}
      {messages.map((m) => (
        <Message key={m.id} message={m} decks={decks} notify={notify} onOpenDeck={onOpenDeck} onSettings={onSettings} onNew={onNew} />
      ))}
      {waiting && (
        <div className={styles.thinking} role="status">Thinking…</div>
      )}
      {approvals.map((p) => (
        <Preview
          key={p.id}
          preview={p}
          onDecide={(allow) => {
            void run(() => window.api.chatDecide(p.id, allow))
            onDecided()
          }}
        />
      ))}
    </ConversationContent>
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

  if (message.role === 'user')
    return (
      <ChatBubble from="user" className={styles.userMessage}>
        {!!message.attachments?.length && (
          <div className={styles.attachments}>
            {message.attachments.map((a) => (
              <span key={`${a.kind}${a.id}`} className={attachmentChip(a)}>
                <AttachmentLabel attachment={a} />
              </span>
            ))}
          </div>
        )}
        {message.text && <MessageContent className={styles.userText}>{message.text}</MessageContent>}
      </ChatBubble>
    )

  if (message.role === 'assistant')
    return (
      <ChatBubble from="assistant" className={styles.assistantMessage} data-status={message.status}>
        <MessageContent className={styles.assistantContent}>
          <div className="md">
            <Markdown text={message.text} />
          </div>
        </MessageContent>
        {message.status === 'interrupted' && <p className={styles.stopped}>Stopped</p>}
        {message.text && message.status !== 'running' && <CopyButton text={message.text} />}
      </ChatBubble>
    )

  if (message.role === 'notice' && message.error) {
    const kind = message.error
    return (
      <Alert className={styles.errorNotice}>
        <TriangleAlertIcon />
        <AlertDescription className={styles.errorDescription}>
          <p>{kind === 'provider' ? message.text : CHAT_ERROR_TEXT[kind]}</p>
          {(kind === 'missing_claude' || kind === 'unsupported') && (
            <Button variant="link" className={styles.settingsLink} onClick={onSettings}>
              Open Settings
            </Button>
          )}
          {kind === 'resume_failed' && (
            <Button variant="link" className={styles.newConversationLink} onClick={onNew}>
              Start a new conversation
            </Button>
          )}
        </AlertDescription>
      </Alert>
    )
  }

  const tool = message.tool
  if (!tool) return null
  const deckId = tool.deckId ?? decks.find((d) => d.path === tool.deck)?.id ?? null
  const stopped = message.status === 'interrupted'
  const quiet = isRead(tool)
  return (
    <Tool className={`${styles.tool} ${quiet ? styles.quietTool : ''} ${tool.state === 'failed' ? styles.failedTool : ''}`}>
      <ToolHeader
        className={`${quiet ? styles.quietToolHeader : ''} ${quiet && tool.state !== 'running' ? styles.completedToolHeader : ''}`}
        title={stopped ? `${toolText({ ...tool, state: 'running' })} · stopped` : `${toolText(tool)}${tool.undone ? ' · undone' : ''}`}
        status={stopped ? null : tool.state === 'running' || !quiet ? tool.state : null}
      >
        {tool.state === 'done' && !quiet && deckId !== null && decks.some((d) => d.id === deckId) && (
          <Button variant="ghost" size="xs" className={styles.toolAction} onClick={() => onOpenDeck(deckId)}>
            Open deck
          </Button>
        )}
        {tool.state === 'done' && tool.undoToken !== undefined && !tool.undone && (
          <Button variant="ghost" size="xs" className={styles.toolAction} onClick={() => void run(() => window.api.chatUndo(message.id, message.conversationId))}>
            Undo
          </Button>
        )}
        {!quiet && !!tool.cards?.length && (
          <ToolDetailsTrigger asChild>
            <Button variant="ghost" size="xs" className={`${styles.toolAction} ${styles.detailsToggle}`}>
              <span data-details="closed">Details</span>
              <span data-details="open">Hide details</span>
            </Button>
          </ToolDetailsTrigger>
        )}
      </ToolHeader>
      {tool.state === 'failed' && tool.error && <p className={styles.toolError}>{tool.error}</p>}
      {/* cards a batch could not change: shown right away, with why */}
      {!!tool.failures?.length && (
        <ul className={styles.toolFailures}>
          {tool.failures.map((f, i) => (
            <li key={i}>
              <span className={styles.cardFront}>{previewText(f.front)}</span>: {f.error}
            </li>
          ))}
        </ul>
      )}
      {!quiet && tool.cards && (
        <ToolContent>
          <ul className={styles.toolCards}>
            {tool.cards.map((c, i) => (
              <li key={i}>
                <span className={styles.cardFront}>{previewText(c.front)}</span>
                {c.back !== undefined && <span className={styles.cardBack}> — {previewText(c.back)}</span>}
                {c.detail && <span className={styles.cardBack}> · {c.detail}</span>}
              </li>
            ))}
          </ul>
        </ToolContent>
      )}
    </Tool>
  )
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopy()
  return (
    <MessageActions className={styles.copyActions}>
      <MessageAction
        className={styles.copyButton}
        tooltip={copied ? 'Copied' : 'Copy answer'}
        onClick={() => copy(text)}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </MessageAction>
    </MessageActions>
  )
}

function Preview({ preview, onDecide }: { preview: ChangePreview; onDecide: (allow: boolean) => void }) {
  // the safe choice has the focus, so a stray Enter changes nothing
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => cancel.current?.focus({ preventScroll: true }), [])
  return (
    <Alert className={styles.approval} role="group" aria-label={preview.title}>
      <div className={styles.approvalBody}>
        <div>
          <h3 className={styles.approvalTitle}>{preview.title}</h3>
          {preview.deck && <p className={styles.approvalDeck}>In {displayPath(preview.deck)}</p>}
        </div>
        {preview.cards.length > 0 && (
          <ul className={styles.approvalCards}>
            {preview.cards.map((c, i) => (
              <li key={i} className={styles.approvalCard}>
                {c.newFront !== undefined || c.newBack !== undefined ? (
                  <>
                    <div className={styles.beforeChange}>
                      <span className={styles.changeLabel}>Now</span>
                      <span><span className={styles.beforeFront}>{previewText(c.front)}</span> — {previewText(c.back)}</span>
                    </div>
                    <div className={styles.afterChange}>
                      <span className={styles.afterLabel}>After</span>
                      <span><span className={styles.afterFront}>{previewText(c.newFront ?? c.front)}</span> — {previewText(c.newBack ?? c.back)}</span>
                    </div>
                  </>
                ) : (
                  <div className={styles.cardContent}>
                    <span className={styles.cardText}>{previewText(c.front)}</span> <span className={styles.cardAnswer}>— {previewText(c.back)}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {preview.details.map((d) => (
          <p key={d} className={styles.approvalDetails}>
            {d}
          </p>
        ))}
      </div>
      <div className={styles.approvalActions}>
        <Button ref={cancel} type="button" className={styles.cancelButton} variant="outline" onClick={() => onDecide(false)}>
          {preview.cancelLabel}
        </Button>
        <Button type="button" className={styles.confirmButton} variant={preview.danger ? 'destructive' : 'default'} onClick={() => onDecide(true)}>
          {preview.confirmLabel}
        </Button>
      </div>
    </Alert>
  )
}
