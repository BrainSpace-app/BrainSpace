import DOMPurify from 'dompurify'
import { useEffect, useMemo, useState } from 'react'
import { mediaUrl } from '../../../shared/api'
import { cleanStyle } from '../../../shared/cardHtml'
import { parsePdfRef } from '../../../shared/pdfs'
import { loadedHighlighter, loadHighlighter, normalizeCode } from '../code'
import { openPdfReference } from '../pdfSession'
import { loadedMath, loadMath } from './MathView'
import { useContributions } from '../plugins/registry'
import { renderCardHtml } from '../plugins/slots'

// Images refer to files in the media folder by name, like in Anki. Remote and data: URLs are dropped.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return
  const src = node.getAttribute('src')
  if (src && !/[:/\\]/.test(src)) node.setAttribute('src', mediaUrl(src))
  else node.removeAttribute('src')
})

// Of inline styles, a block's alignment and text and background colors are kept (see cardHtml.ts).
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName !== 'style') return
  const style = cleanStyle(data.attrValue, node.nodeName)
  if (style) data.attrValue = style
  else data.keepAttr = false
})

const hasMath = (html: string): boolean => /\\\(|\\\[/.test(html)

/** What of a field's HTML is kept: text formatting and images, without active or remote content. */
export const CARD_HTML = {
  ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
    'ul', 'ol', 'li', 'sub', 'sup', 'ruby', 'rt', 'rp', 'pre', 'code', 'blockquote',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img',
    // what the editor makes (cardHtml.ts), plus small text and foldable hints from imports
    'h1', 'h2', 'h3', 'h4', 'mark', 'small', 'details', 'summary'],
  // data-language: the language of a code block (see code.ts); data-pdf-ref: clickable slide/page reference
  ALLOWED_ATTR: ['src', 'alt', 'width', 'height', 'data-language', 'data-pdf-ref', 'style', 'colspan', 'rowspan'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false
}

/** Anki fields contain HTML. Keep text formatting and images without active or remote content. */
const sanitize = (content: string): string => DOMPurify.sanitize(content, CARD_HTML)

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
export function CardContent({ content, side, cardId = null }: { content: string; side: 'front' | 'back'; cardId?: number | null }) {
  // card renderers of plug-ins change the HTML first; what they return is sanitized like any card content
  const renderers = useContributions('cardRenderer')
  const render = useMemo(() => renderCardHtml(content, { side, cardId }, renderers), [content, side, cardId, renderers])
  // the result of the asynchronous renderers replaces the first one, if it still belongs to this render
  const [finished, setFinished] = useState<{ render: typeof render; html: string } | null>(null)
  useEffect(() => {
    if (!render.finish) return
    let live = true
    void render.finish().then((out) => {
      if (live && out !== render.html) setFinished({ render, html: out })
    })
    return () => {
      live = false
    }
  }, [render])
  const html = useMemo(() => sanitize(normalizeCode(finished?.render === render ? finished.html : render.html)), [render, finished])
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

  return (
    <div
      className={`face ${side}`}
      dangerouslySetInnerHTML={{ __html: shown ?? html }}
      onClick={(e) => {
        const refEl = (e.target as HTMLElement).closest<HTMLElement>('[data-pdf-ref]')
        if (!refEl?.dataset.pdfRef) return
        const ref = parsePdfRef(refEl.dataset.pdfRef)
        if (!ref) return
        e.preventDefault()
        e.stopPropagation()
        openPdfReference(ref)
      }}
    />
  )
}
