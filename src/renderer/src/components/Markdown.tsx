import { memo, useEffect, useState, type ReactNode } from 'react'
import { parseBlocks, parseInline, type Inline, type MdBlock } from '../markdown'
import { CodeView } from './CodeView'

// The assistant's Markdown as React elements (see markdown.ts). Links open in the system browser; formulas are
// drawn by MathJax, which loads the first time an answer has one.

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

function inline(spans: Inline[]): ReactNode[] {
  return spans.map((s, i) => {
    switch (s.type) {
      case 'text':
        return s.text
      case 'code':
        return <code key={i}>{s.text}</code>
      case 'math':
        return <MathView key={i} tex={s.tex} display={s.display} />
      case 'strong':
        return <strong key={i}>{inline(s.children)}</strong>
      case 'em':
        return <em key={i}>{inline(s.children)}</em>
      case 'del':
        return <del key={i}>{inline(s.children)}</del>
      case 'link':
        return (
          <a key={i} href={s.href} onClick={open(s.href)} title={s.href} rel="noreferrer">
            {inline(s.children)}
          </a>
        )
    }
  })
}

/** Text with its line breaks kept. */
const lines = (text: string): ReactNode[] => {
  const parts = text.split('\n')
  return parts.flatMap((line, i) => [...inline(parseInline(line)), ...(i < parts.length - 1 ? [<br key={`br${i}`} />] : [])])
}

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

const Block = memo(
  function Block({ block }: { block: MdBlock }): ReactNode {
    const b = block
    switch (b.type) {
      case 'heading': {
        const Tag = (['h3', 'h3', 'h4', 'h5', 'h5', 'h5'] as const)[b.level - 1]
        return <Tag>{inline(parseInline(b.text))}</Tag>
      }
      case 'paragraph':
        return <p>{lines(b.text)}</p>
      case 'code':
        return <CodeBlock code={b.code} language={b.language} />
      case 'math':
        return <MathView tex={b.tex} display />
      case 'quote':
        return (
          <blockquote>
            <Blocks blocks={b.blocks} />
          </blockquote>
        )
      case 'rule':
        return <hr />
      case 'list': {
        const items = b.items.map((item, j) => (
          <li key={j}>
            <Blocks blocks={item} />
          </li>
        ))
        return b.ordered ? <ol start={b.start === 1 ? undefined : b.start}>{items}</ol> : <ul>{items}</ul>
      }
      case 'table':
        return (
          <div className="md-table">
            <table>
              <thead>
                <tr>
                  {b.head.map((h, j) => (
                    <th key={j} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>
                      {inline(parseInline(h))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, j) => (
                  <tr key={j}>
                    {row.map((c, k) => (
                      <td key={k} style={b.align[k] ? { textAlign: b.align[k]! } : undefined}>
                        {inline(parseInline(c))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
    }
  },
  // while an answer streams, only its last block changes: the others keep their elements
  (a, b) => JSON.stringify(a.block) === JSON.stringify(b.block)
)

function Blocks({ blocks }: { blocks: MdBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => (
        <Block key={i} block={b} />
      ))}
    </>
  )
}

export function Markdown({ text }: { text: string }) {
  return <Blocks blocks={parseBlocks(text)} />
}
