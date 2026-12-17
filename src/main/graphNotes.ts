import { createHash } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import type { Nodes } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { allNotes, isWithin, linkedNote, linkTargets, wikiLinkText } from '../shared/notes'
import type { Notes } from './notes'

export interface GraphNote {
  path: string
  name: string
  text: string
  links: string[]
  hash: string
}

const parser = unified().use(remarkParse).use(remarkGfm)

function plainText(node: Nodes): string {
  if ('children' in node) return node.children.map(plainText).join(' ')
  if (node.type === 'text' || node.type === 'code' || node.type === 'inlineCode') return node.value
  return ''
}

export function markdownText(markdown: string): string {
  const body = markdown.replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '')
  return plainText(parser.parse(wikiLinkText(body))).replace(/\s+/g, ' ').trim()
}

export async function graphNotes(notes: Notes, folder: string, signal: AbortSignal): Promise<GraphNote[]> {
  const files = allNotes(notes.tree())
  const result: GraphNote[] = []
  for (const { path, name } of files) {
    if (folder && !isWithin(path, folder)) continue
    if (result.length % 8 === 0) await setImmediate()
    signal.throwIfAborted()
    let markdown: string
    try {
      markdown = notes.read(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    const text = markdownText(markdown)
    const hash = createHash('sha256').update(text).digest('base64')
    const links = linkTargets(markdown).flatMap((target) => linkedNote(files, target)?.path ?? [])
    result.push({ path, name, text, hash, links })
  }
  return result
}
