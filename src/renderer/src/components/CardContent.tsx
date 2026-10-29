import DOMPurify from 'dompurify'
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl } from '../../../shared/api'
import { loadedHighlighter, loadHighlighter, normalizeCode } from '../code'
import { loadedMath, loadMath } from './MathView'

// Images refer to files in the media folder by name, like in Anki. Remote and data: URLs are dropped.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return
  const src = node.getAttribute('src')
  if (src && !/[:/\\]/.test(src)) node.setAttribute('src', mediaUrl(src))
  else node.removeAttribute('src')
})

// Of inline styles, only a paragraph's alignment (set in the editor) is kept.
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName !== 'style') return
  // e.g. from Anki: style="text-align: justify;" or with other declarations next to it
  const align = /(?:^|;)\s*text-align:\s*(left|center|right|justify)\b/i.exec(data.attrValue)
  if (align && /^(P|LI|H1|H2|H3|DIV)$/.test(node.nodeName)) data.attrValue = `text-align: ${align[1].toLowerCase()}`
  else data.keepAttr = false
})

const hasMath = (html: string): boolean => /\\\(|\\\[/.test(html)

/** Anki fields contain HTML. Keep text formatting and images without active or remote content. */
const sanitize = (content: string): string =>
  DOMPurify.sanitize(content, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
      'ul', 'ol', 'li', 'sub', 'sup', 'ruby', 'rt', 'rp', 'pre', 'code', 'blockquote',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img'],
    // data-language: the language of a code block (see code.ts)
    ALLOWED_ATTR: ['src', 'alt', 'width', 'height', 'data-language', 'style'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false
  })

/** Highlights code and typesets formulas, if the libraries for what the HTML contains are loaded. */
function renderNow(html: string, code: boolean, math: boolean): string | null {
  const highlighter = code ? loadedHighlighter() : null
  const mathjax = math ? loadedMath() : null
  if ((code && !highlighter) || (math && !mathjax)) return null
  let out = html
  if (highlighter) out = highlighter.highlightHtml(out)
  if (mathjax) out = mathjax.renderMath(out)
  return out
}

/**
 * Shows a field. Code blocks are highlighted with highlight.js and formulas in \( \) and \[ \]
 * typeset with MathJax. Each library loads on first use and the plain HTML shows until then;
 * after that, cards render in one go, so stepping through them does not flicker.
 */
export function CardContent({ content, side }: { content: string; side: 'front' | 'back' }) {
  const html = useMemo(() => sanitize(normalizeCode(content)), [content])
  const code = html.includes('<pre')
  const math = hasMath(html)
  // bumped when a library has finished loading, to render again
  const [loads, setLoaded] = useState(0)
  const shown = useMemo(() => (code || math ? renderNow(html, code, math) : html), [html, code, math, loads])

  useEffect(() => {
    if (shown !== null) return
    let live = true
    Promise.all([code && loadHighlighter(), math && loadMath()])
      .then(() => live && setLoaded((n) => n + 1))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [shown, code, math])

  return <div className={`face ${side}`} dangerouslySetInnerHTML={{ __html: shown ?? html }} />
}
