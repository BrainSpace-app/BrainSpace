import DOMPurify from 'dompurify'
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl } from '../../../shared/api'
import { loadHighlighter, normalizeCode } from '../code'
import { loadMath } from './MathView'

// Images refer to files in the media folder by name, like in Anki. Remote and data: URLs are dropped.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return
  const src = node.getAttribute('src')
  if (src && !/[:/\\]/.test(src)) node.setAttribute('src', mediaUrl(src))
  else node.removeAttribute('src')
})

const hasMath = (html: string): boolean => /\\\(|\\\[/.test(html)

/** Anki fields contain HTML. Keep text formatting and images without active or remote content. */
const sanitize = (content: string): string =>
  DOMPurify.sanitize(content, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
      'ul', 'ol', 'li', 'sub', 'sup', 'ruby', 'rt', 'rp', 'pre', 'code', 'blockquote',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img'],
    // data-language: the language of a code block (see code.ts)
    ALLOWED_ATTR: ['src', 'alt', 'width', 'height', 'data-language'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })

/**
 * Shows a field. Code blocks are highlighted with highlight.js and formulas in \( \) and \[ \]
 * typeset with MathJax; each library loads on first use, until then the plain HTML shows.
 */
export function CardContent({ content, side }: { content: string; side: 'front' | 'back' }) {
  const html = useMemo(() => sanitize(normalizeCode(content)), [content])
  const [rendered, setRendered] = useState<{ from: string; html: string } | null>(null)

  useEffect(() => {
    const code = html.includes('<pre')
    const math = hasMath(html)
    if (!code && !math) return
    let live = true
    ;(async () => {
      let out = html
      if (code) out = (await loadHighlighter()).highlightHtml(out)
      if (math) out = (await loadMath()).renderMath(out)
      if (live) setRendered({ from: html, html: out })
    })().catch(() => {})
    return () => {
      live = false
    }
  }, [html])

  const shown = rendered?.from === html ? rendered.html : html
  return <div className={`face ${side}`} dangerouslySetInnerHTML={{ __html: shown }} />
}
