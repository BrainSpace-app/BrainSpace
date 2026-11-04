import { CHAT_FILE_BYTES, CHAT_FILE_LIMIT, CHAT_PDF_PAGES, CHAT_TOTAL_FILE_BYTES, isChatFile, pdfPages, type ChatAttachment } from '../../shared/chat'

export interface Mention { start: number; end: number; query: string }

/** Only the active word at the caret, so email addresses and earlier mentions stay plain text. */
export function mentionAt(text: string, caret: number): Mention | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
  return match ? { start: caret - match[1].length - 1, end: caret + (/^[^\s@]*/.exec(text.slice(caret))?.[0].length ?? 0), query: match[1] } : null
}

export function removeMention(text: string, mention: Mention): { text: string; caret: number } {
  return { text: text.slice(0, mention.start) + text.slice(mention.end).replace(/^ /, ''), caret: mention.start }
}

export function appendAttachments(current: ChatAttachment[], added: ChatAttachment[]): ChatAttachment[] {
  const result = [...current]
  for (const a of added) if (!result.some((r) => r.kind === a.kind && r.id === a.id)) result.push(a)
  const files = result.filter(isChatFile)
  if (files.length > CHAT_FILE_LIMIT) throw new Error(`Attach at most ${CHAT_FILE_LIMIT} files per message.`)
  for (const f of files) if (f.size > CHAT_FILE_BYTES[f.kind].max) throw new Error(CHAT_FILE_BYTES[f.kind].tooLarge)
  if (files.reduce((n, a) => n + a.size, 0) > CHAT_TOTAL_FILE_BYTES) throw new Error('Attachments must total at most 20 MiB per message.')
  if (pdfPages(files) > CHAT_PDF_PAGES) throw new Error(`Attach at most ${CHAT_PDF_PAGES} PDF pages per message.`)
  return result
}

export function referenceKey(key: string, shift: boolean, open: boolean): 'next' | 'previous' | 'select' | 'dismiss' | null {
  if (!open || shift) return null
  return key === 'ArrowDown' ? 'next' : key === 'ArrowUp' ? 'previous' : key === 'Enter' ? 'select' : key === 'Escape' ? 'dismiss' : null
}
