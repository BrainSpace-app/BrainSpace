// The study assistant (main/chat.ts runs it, views/Assistant.tsx shows it): conversations with Claude Code,
// which can use BrainSpace's tools. The window only sees these normalized shapes, never the SDK's messages.

import type { McpToolName } from './mcpTools'

/** A deck or card the learner attached to a message, so the assistant looks at it. */
export interface ChatReference {
  kind: 'deck' | 'card'
  id: number
  /** The deck's path or the card's question, as text. */
  title: string
}

/** A Markdown note from the notes folder; its text goes into the message when it is sent. */
export interface ChatNote {
  kind: 'note'
  /** The note's path in the notes folder. */
  id: string
  title: string
}

/** The most of one note, and of all notes in a message, that the assistant is given. */
export const CHAT_NOTE_CHARS = 30_000
export const CHAT_NOTES_TOTAL_CHARS = 60_000

/** `id` is the app-owned file name: a pending upload while in a draft, a conversation's file once sent. */
export interface ChatImage {
  kind: 'image'
  id: string
  title: string
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  size: number
}

/** Stored and sent like an image, but it has no preview, and the API limits its pages. */
export interface ChatPdf {
  kind: 'pdf'
  id: string
  title: string
  mediaType: 'application/pdf'
  size: number
  pages: number
}

export type ChatFile = ChatImage | ChatPdf
/** What an upload returns; the window adds the title it knows. */
export type StoredChatFile = Omit<ChatImage, 'title'> | Omit<ChatPdf, 'title'>
export type ChatAttachment = ChatReference | ChatNote | ChatFile
export const isChatFile = (a: ChatAttachment): a is ChatFile => a.kind === 'image' || a.kind === 'pdf'
export const isChatNote = (a: ChatAttachment): a is ChatNote => a.kind === 'note'

export const CHAT_FILE_LIMIT = 5
export const CHAT_FILE_BYTES: Record<ChatFile['kind'], { max: number; tooLarge: string }> = {
  image: { max: 5 * 1024 * 1024, tooLarge: 'Each image must be at most 5 MiB.' },
  pdf: { max: 20 * 1024 * 1024, tooLarge: 'Each PDF must be at most 20 MiB.' }
}
export const CHAT_TOTAL_FILE_BYTES = 20 * 1024 * 1024
/** The API rejects a request with more PDF pages than this, when the context window is under 1M tokens. */
export const CHAT_PDF_PAGES = 100
export const CHAT_FILE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,application/pdf'
export const pdfPages = (attachments: ChatAttachment[]): number => attachments.reduce((n, a) => n + (a.kind === 'pdf' ? a.pages : 0), 0)

export interface Conversation {
  id: number
  title: string
  /** The model chosen in the conversation's menu; null for Claude Code's default. */
  model: string | null
  /** Epoch ms. */
  createdAt: number
  updatedAt: number
  /** A turn is running right now. */
  running: boolean
}

export type ChatRole = 'user' | 'assistant' | 'tool' | 'notice'
export type ChatStatus = 'done' | 'running' | 'interrupted' | 'error'

/** Why a turn could not finish; the window words it for the learner (see `CHAT_ERROR_TEXT`). */
export type ChatErrorKind =
  | 'not_signed_in'
  | 'limit'
  | 'offline'
  | 'missing_claude'
  | 'unsupported'
  | 'crashed'
  | 'resume_failed'

/** BrainSpace's tools the assistant can use: all but add_image, which reads files and the web. */
export type ChatToolName = Exclude<McpToolName, 'add_image'>

/** What a tool did, in learning terms. */
export interface ToolInfo {
  name: ChatToolName
  /** The deck it is about, as a path, when known. */
  deck: string | null
  deckId: number | null
  state: 'running' | 'done' | 'denied' | 'failed'
  /** For add_cards: cards added and skipped as duplicates. */
  added?: number
  skipped?: number
  /** Cards it changed, moved or deleted. */
  count?: number
  /** Takes the change back (window.api.chatUndo). */
  undoToken?: number
  /** The learner took it back with Undo. */
  undone?: boolean
  /** The cards it touched, for the details. */
  cards?: { front: string; back?: string }[]
}

export interface ChatMessage {
  id: number
  conversationId: number
  role: ChatRole
  /** Markdown for the assistant, plain text for the learner; empty for tool rows. */
  text: string
  status: ChatStatus
  tool?: ToolInfo
  attachments?: ChatAttachment[]
  /** On a notice: what went wrong. */
  error?: ChatErrorKind
  createdAt: number
}

/** A change to existing learning material, waiting for the learner to accept or keep things as they are. */
export interface ChangePreview {
  /** Answer it with `chatDecide`. */
  id: string
  conversationId: number
  title: string
  /** Where the change happens, e.g. the deck path. */
  deck: string | null
  /** The affected cards; `newFront`/`newBack` when they would change. */
  cards: { front: string; back: string; newFront?: string; newBack?: string }[]
  /** Other parts of the change, in words, e.g. "New name: Cells". */
  details: string[]
  confirmLabel: string
  cancelLabel: string
  danger: boolean
}

/** What the main process tells the window about conversations, as they happen. */
export type ChatEvent =
  /** A new message, or a changed one (a finished tool, a turn's end). */
  | { type: 'message'; message: ChatMessage }
  /** More of an assistant answer. */
  | { type: 'text'; conversationId: number; messageId: number; delta: string }
  | { type: 'approval'; preview: ChangePreview }
  | { type: 'approval_closed'; conversationId: number; id: string }
  /** A turn started or ended. */
  | { type: 'turn'; conversationId: number; running: boolean }
  | { type: 'conversation'; conversation: Conversation }

/** The installed Claude Code, for Settings. */
export interface ClaudeStatus {
  found: boolean
  /** The executable used. */
  path: string | null
  version: string | null
  /** The path chosen in Settings, if any. */
  override: string | null
  /** Why it cannot be used, when it cannot. */
  error: string | null
}

export interface ChatModel {
  value: string
  displayName: string
}

/** Claude Code's own default model; it is passed as no model at all. */
export const DEFAULT_MODEL = 'default'

/** The models offered before Claude Code has listed its own (the assistant and the voice quiz offer the same). */
export const FALLBACK_MODELS: ChatModel[] = [
  { value: 'sonnet', displayName: 'Sonnet' },
  { value: 'opus', displayName: 'Opus' },
  { value: 'haiku', displayName: 'Haiku' }
]

/** One page of a conversation's messages, oldest first; `more` when older ones exist. */
export interface ChatPage {
  messages: ChatMessage[]
  more: boolean
}

export const CHAT_ERROR_TEXT: Record<ChatErrorKind, string> = {
  not_signed_in: 'Claude Code is not signed in. Open a terminal, run `claude` once and sign in, then try again.',
  limit: 'Your Claude subscription has reached its usage limit for now. Try again later.',
  offline: 'Claude could not be reached. Check your internet connection, then try again.',
  missing_claude: 'Claude Code could not be found. Settings › Study assistant shows how to install it.',
  unsupported: 'This version of Claude Code is too old for BrainSpace. Update it in a terminal, then try again.',
  crashed: 'Claude Code stopped unexpectedly. Your conversation is saved; send your message again to continue.',
  resume_failed: 'This conversation cannot be continued with Claude. Your transcript is kept; start a new conversation to go on.'
}
