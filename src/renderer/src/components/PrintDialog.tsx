import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { createPortal } from 'react-dom'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { loadHighlighter } from '../code'
import { subtreeIds } from '../decks'
import { useRun } from '../hooks'
import { isMac } from '../platform'
import { plural, type Notify } from '../util'
import { CardContent } from './CardContent'
import { loadMath } from './MathView'
import { Modal } from './Modal'
import { DialogButtons, Segmented, SettingRow } from './ui'
import '../print.css'

// Printing a deck with its subdecks as a PDF: the sheet below is rendered next to the app (hidden on screen, see
// print.css), then saved with the app's styles as a page of its own. On macOS the main process prints that page
// into a PDF with WebKit (native/pdf); elsewhere it opens in the default browser, which prints it. No PDF
// library is needed.

type Answers = 'below' | 'end'
/** Black and white saves ink and prints well on a laser printer. */
type Colors = 'color' | 'bw'

/** Cheerful colors, one per deck section, in turn. */
const COLORS = ['#ff7a59', '#f5a700', '#22b07d', '#3a8dde', '#9b5de5', '#f15bb5']

const CHEERS = ['You’ve got this! 🌟', 'Small steps, big brain 🧠', 'Learn, smile, repeat 😄', 'Future you says thanks 🎉']

/** The deck and each subdeck with cards, in the sidebar's order. */
function sectionsOf(decks: DeckInfo[], root: DeckInfo, cards: CardRecord[]) {
  const ids = subtreeIds(decks, root.id)
  return decks
    .filter((d) => ids.has(d.id))
    .map((d) => ({ deck: d, cards: cards.filter((c) => c.deckId === d.id) }))
    .filter((s) => s.cards.length > 0)
}

type Section = ReturnType<typeof sectionsOf>[number]

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/**
 * Images go into the study sheet itself, as data: URLs: the saved page does not depend on the media server, whose
 * address changes when the app restarts. They are scaled down to print size as JPEG, so the page and its PDF stay
 * small; a JPEG that is small enough already goes in as it is.
 */
async function compactImage(img: HTMLImageElement, maxWidth: number): Promise<void> {
  // read through fetch: drawn straight from the <img>, the media server's image would lock the canvas
  const blob = await (await fetch(img.src)).blob()
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  const scale = Math.min(1, maxWidth / bitmap.width)
  if (scale === 1 && blob.type === 'image/jpeg') {
    img.src = await dataUrl(blob)
    await img.decode()
    return
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const g = canvas.getContext('2d')!
  // transparent parts of PNGs would turn black in a JPEG
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  img.src = canvas.toDataURL('image/jpeg', 0.8)
  await img.decode()
}

/**
 * Fields keep their line breaks (white-space: pre-line), so the line breaks between a field's lists and
 * paragraphs in its HTML would show as empty lines on paper.
 */
function dropBlankLines(root: HTMLElement): void {
  const block = (n: Node | null): boolean => n instanceof HTMLElement && /^(P|DIV|UL|OL|LI|PRE|TABLE|BLOCKQUOTE|HR)$/.test(n.tagName)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const blank: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text
    if (!/^\s*$/.test(text.data) || text.parentElement?.closest('pre')) continue
    const { previousSibling: before, nextSibling: after } = text
    if ((!before || block(before)) && (!after || block(after))) blank.push(text)
  }
  for (const t of blank) t.remove()
}

const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** The sheet as a whole HTML page, with the app's styles and a print button that is not printed. */
function sheetPage(sheet: HTMLElement, title: string): string {
  const css = [...document.styleSheets]
    .map((s) => {
      try {
        return [...s.cssRules].map((r) => r.cssText).join('\n')
      } catch {
        return ''
      }
    })
    .join('\n')
  const extra = `
@media screen {
  html, body { height: auto !important; overflow: auto !important; background: #ece8f3 !important; }
  body { margin: 0; padding: 0 1rem 2rem; }
  .print-sheet { display: block !important; max-width: 190mm; margin: 0 auto; background: #fff; padding: 8mm; }
  .sheet-banner {
    position: sticky; top: 0; z-index: 1; display: flex; gap: 1rem; align-items: center; justify-content: center;
    padding: 0.75rem; margin: 0 -1rem 1rem; background: #2b2340; color: #fff; font: 600 0.9rem system-ui, sans-serif;
  }
  .sheet-banner button {
    font: inherit; border: 0; border-radius: 99px; padding: 0.45rem 1.2rem; background: #ffc857; color: #2b2340; cursor: pointer;
  }
}
@media print { .sheet-banner { display: none !important; } }`
  return `<!doctype html>
<html lang="${document.documentElement.lang || 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>${css}${extra}</style></head>
<body>
<div class="sheet-banner"><span>Print this study sheet, or save it as a PDF</span><button onclick="print()">Print…</button></div>
${sheet.outerHTML}
</body>
</html>`
}

/** Everything an image, formula or code block needs before the page is printed. */
async function untilRendered(root: HTMLElement): Promise<void> {
  dropBlankLines(root)
  await Promise.all([...root.querySelectorAll('img')].map((img) => compactImage(img, 1200).catch(() => img.decode().catch(() => {}))))
  await document.fonts.ready
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

export function PrintDialog({ deck, decks, notify, onClose }: { deck: DeckInfo; decks: DeckInfo[]; notify: Notify; onClose: () => void }) {
  const [answers, setAnswers] = useState<Answers>('below')
  const [colors, setColors] = useState<Colors>('color')
  const [sheet, setSheet] = useState<Section[] | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const run = useRun(notify)

  const prepare = (): Promise<void> =>
    run(async () => {
      const cards = await window.api.printCards(deck.id)
      if (cards.length === 0) return notify('This deck has no cards to print', 'error')
      // load the highlighter and MathJax first, so every card renders in one go
      const all = cards.map((c) => c.front + c.back).join('')
      await Promise.all([all.includes('<pre') && loadHighlighter(), /\\\(|\\\[/.test(all) && loadMath()])
      setSheet(sectionsOf(decks, deck, cards))
    })

  // once the sheet is on the page: wait for its images, then print
  useEffect(() => {
    if (!sheet || !sheetRef.current) return
    void run(async () => {
      await untilRendered(sheetRef.current!)
      const footer = `BrainSpace · ${deck.path.split('::').join(' › ')}`
      const result = await window.api.printSheet(deck.name, sheetPage(sheetRef.current!, deck.name), footer)
      if (!result) return
      notify(result.pdf ? 'PDF saved' : 'Study sheet opened in your browser')
      onClose()
    }).finally(() => setSheet(null))
  }, [sheet])

  return (
    <>
      <Modal
        title={`Print “${deck.name}”`}
        onClose={onClose}
        footer={<DialogButtons onCancel={onClose} onConfirm={() => void prepare()} confirmLabel={sheet ? 'Preparing…' : isMac ? 'Save as PDF…' : 'Open Study Sheet…'} disabled={!!sheet} />}
      >
        <p className="muted">
          A study sheet with {plural(deck.total, 'card')}
          {subtreeIds(decks, deck.id).size > 1 && ', including the subdecks'}. Each card has three boxes to tick off when you
          knew it.
        </p>
        <SettingRow label="Answers">
          <Segmented
            value={answers}
            onChange={setAnswers}
            options={[
              ['below', 'Below each question'],
              ['end', 'At the end (self-test)']
            ]}
          />
        </SettingRow>
        <SettingRow label="Colors">
          <Segmented
            value={colors}
            onChange={setColors}
            options={[
              ['color', 'Colorful'],
              ['bw', 'Black & white']
            ]}
          />
        </SettingRow>
      </Modal>
      {sheet && createPortal(<PrintSheet ref={sheetRef} root={deck} sections={sheet} answers={answers} colors={colors} />, document.body)}
    </>
  )
}

function PrintSheet({
  ref,
  root,
  sections,
  answers,
  colors
}: {
  ref: Ref<HTMLDivElement>
  root: DeckInfo
  sections: Section[]
  answers: Answers
  colors: Colors
}) {
  const total = sections.reduce((n, s) => n + s.cards.length, 0)
  const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  const cheer = CHEERS[root.id % CHEERS.length]
  const parents = root.path.split('::').slice(0, -1)
  let number = 0

  return (
    <div className={`print-sheet ${colors}`} ref={ref}>
      <section className="print-cover">
        <div className="blob one" />
        <div className="blob two" />
        <div className="blob three" />
        <div className="cover-emoji">{root.icon ?? '📚'}</div>
        {parents.length > 0 && <p className="cover-path">{parents.join(' › ')}</p>}
        <h1>{root.name}</h1>
        <p className="cover-cheer">{cheer}</p>
        <div className="cover-chips">
          <span><i className="emoji">🃏</i> {plural(total, 'card')}</span>
          {sections.length > 1 && <span><i className="emoji">🗂️</i> {plural(sections.length, 'topic')}</span>}
          <span><i className="emoji">📅</i> {date}</span>
        </div>
        {sections.length > 1 && (
          <ol className="cover-topics">
            {sections.map((s, i) => (
              <li key={s.deck.id} style={{ '--c': COLORS[i % COLORS.length] } as CSSProperties}>
                <span className="dot" />
                <span>{s.deck.icon && <i className="emoji">{s.deck.icon} </i>}{s.deck.name}</span>
                <span className="count">{s.cards.length}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="cover-how">
          <b>How to use this sheet</b>
          {answers === 'end'
            ? 'Answer each question in your head or on paper, then check the answers at the end of the topic.'
            : 'Cover the answer with your hand, say it out loud, then peek.'}{' '}
          Tick a box ✓ each time you knew it — three ticks and it’s yours!
        </div>
      </section>

      {sections.map((s, i) => {
        const first = number + 1
        const style = { '--c': COLORS[i % COLORS.length] } as CSSProperties
        return (
          <section className="print-topic" key={s.deck.id} style={style}>
            <header className="topic-head">
              <span className="topic-emoji">{s.deck.icon ?? ['🌈', '🚀', '🍀', '🎈', '🦄', '🌻'][i % 6]}</span>
              <div>
                {/* where a deeper subdeck sits below the printed deck */}
                {s.deck.depth > root.depth + 1 && <p>{s.deck.path.split('::').slice(root.depth + 1, -1).join(' › ')}</p>}
                <h2>{s.deck.name}</h2>
              </div>
              <span className="topic-count">{plural(s.cards.length, 'card')}</span>
            </header>
            {s.cards.map((card) => {
              number++
              return (
                <article className="print-card" key={card.id}>
                  <span className="card-number">{number}</span>
                  <div className="card-body">
                    <CardContent content={card.front} side="front" />
                    {answers === 'below' && (
                      <div className="card-a">
                        <CardContent content={card.back} side="back" />
                      </div>
                    )}
                  </div>
                  <span className="ticks" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                </article>
              )
            })}
            {answers === 'end' && (
              <div className="answer-key">
                <h3>✨ Answers</h3>
                {s.cards.map((card, j) => (
                  <div className="key-row" key={card.id}>
                    <span className="card-number">{first + j}</span>
                    <CardContent content={card.back} side="back" />
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      })}
      <p className="print-end">🎉 That’s all {plural(total, 'card')} — well done!</p>
    </div>
  )
}
