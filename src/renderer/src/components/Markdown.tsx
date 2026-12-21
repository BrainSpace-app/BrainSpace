import { Children, memo, useEffect, useMemo, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { useCopy } from '../hooks'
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
  let svg: string | null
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

function CodeBlock({ code, language }: { code: string; language: string }) {
  const { copied, copy } = useCopy()
  return (
    <div className="md-code">
      <div className="md-code-bar">
        <span>{language || 'code'}</span>
        <button type="button" onClick={() => copy(code)}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <CodeView code={code} language={language} />
    </div>
  )
}

// Stable component types keep code/math state while the answer streams.
const documentComponents: Components = {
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
      return <MathView tex={Children.toArray(children).filter((child) => typeof child === 'string' || typeof child === 'number').join('').trim()} display={classes.includes('math-display')} />
    return <code>{children}</code>
  }
}

// in answers, headings stay small next to the text around them
const components: Components = {
  ...documentComponents,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  h3: ({ children }) => <h4>{children}</h4>,
  h4: ({ children }) => <h5>{children}</h5>,
  h5: ({ children }) => <h5>{children}</h5>,
  h6: ({ children }) => <h5>{children}</h5>
}

const remarkPlugins = [remarkGfm, remarkMath, remarkDisplayMath, remarkBreaks]

/** `document` keeps headings at full size, as in a note. */
export const Markdown = memo(function Markdown({ text, document }: { text: string; document?: boolean }) {
  const source = useMemo(() => prepareMarkdown(text), [text])
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} components={document ? documentComponents : components} urlTransform={safeHref}>
      {source}
    </ReactMarkdown>
  )
})
