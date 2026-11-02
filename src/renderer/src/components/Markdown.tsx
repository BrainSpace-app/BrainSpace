import { memo, useEffect, useMemo, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { prepareMarkdown, remarkDisplayMath, safeHref } from '../markdown'
import { CodeView } from './CodeView'

// Markdown renders as React elements. Raw answer HTML stays text; formulas use
// the existing lazy MathJax renderer and links open in the system browser.

const open = (href: string) => (e: React.MouseEvent): void => {
  e.preventDefault()
  void window.api.openExternal(href).catch(() => {})
}

type MathModule = typeof import('../math')
let mathModule: MathModule | null = null
let mathLoading: Promise<MathModule> | null = null
const loadMath = (): Promise<MathModule> => (mathLoading ??= import('../math').then((m) => (mathModule = m)))

const MathView = memo(function MathView({ tex, display }: { tex: string; display: boolean }) {
  const [, loaded] = useState(0)
  useEffect(() => {
    if (!mathModule) void loadMath().then(() => loaded(1), () => {})
  }, [])
  let svg: string | null = null
  try {
    svg = mathModule?.texToSvg(tex, display) ?? null
  } catch {
    svg = null
  }
  if (svg === null)
    return (
      <span className={`md-math ${display ? 'display' : ''} source`}>
        <code>{tex}</code>
      </span>
    )
  // MathJax's own SVG from the formula's text: no markup from the answer reaches the page
  return <span className={`md-math ${display ? 'display' : ''}`} title={tex} dangerouslySetInnerHTML={{ __html: svg }} />
})

/** A code block with its language and a copy button above it, as chat tools show them. */
function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="md-code">
      <div className="md-code-bar">
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={() =>
            void window.api.copyText(code).then(
              () => setCopied(true),
              () => {}
            )
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <CodeView code={code} language={language} />
    </div>
  )
}

// Stable component types keep code/math state while the answer streams.
const components: Components = {
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h5>{children}</h5>,
  h5: ({ children }) => <h5>{children}</h5>,
  h6: ({ children }) => <h5>{children}</h5>,
  a: ({ href, children }) =>
    href ? (
      <a href={href} onClick={open(href)} title={href} rel="noreferrer">{children}</a>
    ) : <>{children}</>,
  // Answers may mention image syntax; don't make automatic network requests.
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => (
    <div className="md-table"><table>{children}</table></div>
  ),
  pre: ({ node, children }) => {
    const code = node?.children[0]
    if (code?.type !== 'element' || code.tagName !== 'code') return <pre>{children}</pre>
    const text = code.children.map((child) => child.type === 'text' ? child.value : '').join('')
    const classes = String(code.properties.className ?? '').split(/[ ,]+/)
    if (classes.includes('math-display')) return <MathView tex={text.trim()} display />
    const language = classes.find((name) => name.startsWith('language-'))?.slice(9) ?? ''
    return <CodeBlock code={text.replace(/\n$/, '')} language={language} />
  },
  code: ({ className, children }) => {
    const classes = className?.split(' ') ?? []
    if (classes.includes('math-inline') || classes.includes('math-display'))
      return <MathView tex={String(children).trim()} display={classes.includes('math-display')} />
    return <code>{children}</code>
  }
}

const remarkPlugins = [remarkGfm, remarkMath, remarkDisplayMath, remarkBreaks]

export function Markdown({ text }: { text: string }) {
  const source = useMemo(() => prepareMarkdown(text), [text])
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} components={components} urlTransform={safeHref}>
      {source}
    </ReactMarkdown>
  )
}
