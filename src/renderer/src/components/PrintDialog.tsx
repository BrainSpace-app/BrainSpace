import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { mediaUrl, type CardRecord, type DeckInfo, type PrintTarget } from '../../../shared/api'
import { loadHighlighter } from '../code'
import { subtreeIds } from '../decks'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import type { SharedSpaceMount } from '../../../shared/sharedSpaces'
import { placePath, useSharedSpaces } from '../sharedSpaces'
import { plural, type Notify } from '../util'
import { CardContent } from './CardContent'
import { loadMath } from './MathView'
import { Modal } from './Modal'
import { ProgressSteps } from './ProgressSteps'
import { PrintQuiz, QuizKey, quizKeyStyles } from './PrintQuiz'
import { useCardTypeSettings } from './CardTypeSettings'
import { printedVariant } from '../../../shared/cardTypes'
import { DialogButtons, Segmented, SettingRow } from './ui'
import styles from '../css/PrintDialog.module.css'
import '../print.css'

// Printing a deck with its subdecks, or the decks of a folder, as a PDF: the sheet below is rendered next to the app (hidden on screen, see
// print.css), then saved with the app's styles as a page of its own, which the main process prints into a PDF:
// with WebKit on macOS (native/pdf), with Edge or Chrome on Windows and Linux. No PDF library is needed.

type Answers = 'below' | 'end'

/** The cover's topic list in columns, filled top to bottom: one up to 8 topics, then two, three from 30. */
const coverColumns = (n: number): CSSProperties => {
  const cols = n > 30 ? 3 : n > 8 ? 2 : 1
  return { '--cols': cols, '--rows': Math.ceil(n / cols) } as CSSProperties
}

/** Text printed invisibly with a topic's heading, so its page can be found in the PDF (native/pdf/main.swift). */
const topicMark = (deckId: number): string => `BSTOPIC${deckId}X`

/** Which step of printing runs (see `steps`), and how far it is when it counts something. */
type Progress = { step: number; done: number; total: number }
/** Black and white saves ink and prints well on a laser printer; it goes with each design. */
type Colors = 'color' | 'bw'
/** The sheet's look (print.css): the cheerful one, or one of three calmer ones. */
type Design = 'playful' | 'clean' | 'notebook' | 'classic'

const DESIGNS: { id: Design; label: string; hint: string }[] = [
  { id: 'playful', label: 'Playful', hint: 'Colorful and cheerful' },
  { id: 'clean', label: 'Clean', hint: 'White, fine lines' },
  { id: 'notebook', label: 'Notebook', hint: 'Ruled paper, highlighter' },
  { id: 'classic', label: 'Classic', hint: 'Serif, like a book' }
]

/** Question and answer, or cards that have other types (shared/cardTypes.ts) as a quiz to tick on paper. */
type Asked = 'qa' | 'quiz'

interface PrintOptions {
  design: Design
  answers: Answers
  colors: Colors
  asked: Asked
}

/** The options last used, kept in the settings; anything unknown falls back to the default. */
function readOptions(stored: unknown): PrintOptions {
  const o = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof PrintOptions, unknown>>
  return {
    design: DESIGNS.some((d) => d.id === o.design) ? (o.design as Design) : 'playful',
    answers: o.answers === 'end' ? 'end' : 'below',
    colors: o.colors === 'bw' ? 'bw' : 'color',
    asked: o.asked === 'quiz' ? 'quiz' : 'qa'
  }
}

/** Cheerful colors, one per deck section, in turn. */
const COLORS = ['#ff7a59', '#f5a700', '#22b07d', '#3a8dde', '#9b5de5', '#f15bb5']

const CHEERS = ['You’ve got this! 🌟', 'Small steps, big brain 🧠', 'Learn, smile, repeat 😄', 'Future you says thanks 🎉']

/** What is printed: a deck with its subdecks, or a folder (or space) with the decks in it. */
export type Printed = { deck: DeckInfo } | { folder: { path: string; name: string; decks: DeckInfo[] } }

interface Section {
  deck: DeckInfo
  cards: CardRecord[]
  /** Where the deck sits below what is printed, shown above its name. */
  under: string[]
}

/** How the printed thing shows on the cover, in the footer and in the dialog. */
interface Cover {
  name: string
  icon: string
  parents: string[]
  footer: string
  seed: number
}

const coverOf = (printed: Printed, shared: readonly SharedSpaceMount[]): Cover => {
  if ('deck' in printed) {
    const { deck } = printed
    return { name: deck.name, icon: deck.icon ?? '📚', parents: deck.path.split('::').slice(0, -1), footer: deck.path.split('::').join(' › '), seed: deck.id }
  }
  const { name } = printed.folder
  const path = placePath(shared, printed.folder.path)
  return { name, icon: '📁', parents: path.split('/').slice(0, -1), footer: path.split('/').join(' › '), seed: path.length }
}

const rootDecks = (printed: Printed): DeckInfo[] => ('deck' in printed ? [printed.deck] : printed.folder.decks)

/** Each deck below what is printed that has cards, in the sidebar's order. */
export function sectionsOf(decks: DeckInfo[], printed: Printed, cards: CardRecord[]): Section[] {
  return rootDecks(printed).flatMap((root) => {
    const ids = subtreeIds(decks, root.id)
    // a printed deck's own name is on the cover; in a folder, each deck's name is part of its subdecks' place
    const from = 'deck' in printed ? root.depth + 1 : root.depth
    return decks
      .filter((d) => ids.has(d.id))
      .map((d) => ({ deck: d, cards: cards.filter((c) => c.deckId === d.id), under: d.path.split('::').slice(from, -1) }))
      .filter((s) => s.cards.length > 0)
  })
}

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'))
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

const PRINT_SCRIPT = `document.querySelector('.sheet-banner button').addEventListener('click', () => print())`
const PRINT_SCRIPT_HASH = 'sha256-1+iHy5qm5D7mOs4GqUEJqPKfuWOUMXpHECdw/jzLtW0='

function sheetPolicy(): string {
  const mediaServer = new URL(mediaUrl('')).origin
  return [
    "default-src 'none'",
    `script-src '${PRINT_SCRIPT_HASH}'`,
    "style-src 'unsafe-inline'",
    'font-src data:',
    `img-src data: ${mediaServer}`,
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}

/** The sheet as a whole HTML page, with the app's styles and a print button that is not printed. */
export function sheetPage(sheet: HTMLElement, title: string): string {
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
<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${sheetPolicy()}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>${css}${extra}</style></head>
<body>
<div class="sheet-banner"><span>Print this study sheet, or save it as a PDF</span><button>Print…</button></div>
<script>${PRINT_SCRIPT}</script>
${sheet.outerHTML}
</body>
</html>`
}

/** Everything an image, formula or code block needs before the page is printed. `onImage` counts the images. */
async function untilRendered(root: HTMLElement, onImage: (done: number, total: number) => void): Promise<void> {
  dropBlankLines(root)
  const images = [...root.querySelectorAll('img')]
  let done = 0
  onImage(0, images.length)
  await Promise.all(
    images.map((img) =>
      compactImage(img, 1200)
        .catch(() => img.decode().catch(() => {}))
        .then(() => onImage(++done, images.length))
    )
  )
  await document.fonts.ready
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

export function PrintDialog({ printed, decks, notify, onClose }: { printed: Printed; decks: DeckInfo[]; notify: Notify; onClose: () => void }) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const cover = coverOf(printed, sharedSpaces)
  const roots = rootDecks(printed)
  const total = roots.reduce((n, d) => n + d.total, 0)
  const [stored, setOptions] = useSetting('print', readOptions)
  const [cardTypes] = useCardTypeSettings()
  // with card types off, every card is question and answer
  const options = cardTypes.on ? stored : { ...stored, asked: 'qa' as const }
  const set = (change: Partial<PrintOptions>): void => setOptions((current) => ({ ...current, ...change }))
  const [sheet, setSheet] = useState<Section[] | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const target = useRef<PrintTarget | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const run = useRun(notify)

  // where the PDF goes is asked first, so the rest runs without a stop
  const prepare = async (): Promise<void> => {
    let started = false
    await run(async () => {
      target.current = await window.api.printTarget(cover.name)
      if (!target.current) return
      setProgress({ step: 0, done: 0, total: 0 })
      const cards = await window.api.printCards(roots.map((d) => d.id))
      if (cards.length === 0) return notify(`This ${'deck' in printed ? 'deck' : 'folder'} has no cards to print`, 'error')
      // load the highlighter and MathJax first, so every card renders in one go
      const all = cards.map((c) => c.front + c.back).join('')
      await Promise.all([all.includes('<pre') && loadHighlighter(), /\\\(|\\\[/.test(all) && loadMath()])
      setSheet(sectionsOf(decks, printed, cards))
      started = true
    })
    if (!started) setProgress(null)
  }

  // once the sheet is on the page: wait for its images, then print
  useEffect(() => {
    if (!sheet || !sheetRef.current || !target.current) return
    const to = target.current
    void run(async () => {
      await untilRendered(sheetRef.current!, (done, total) => setProgress({ step: 1, done, total }))
      setProgress({ step: 2, done: 0, total: 0 })
      const result = await window.api.printSheet(cover.name, sheetPage(sheetRef.current!, cover.name), `BrainSpace · ${cover.footer}`, to)
      notify(result.pdf ? 'PDF saved' : 'Study sheet opened in your browser')
      onClose()
    }).finally(() => {
      setSheet(null)
      setProgress(null)
    })
  }, [sheet])

  const steps = [
    { label: 'Loading the cards', weight: 10 },
    { label: 'Preparing the images', weight: 40 },
    { label: target.current && 'browser' in target.current ? 'Opening it in your browser' : 'Creating the PDF', weight: 50 }
  ]

  return (
    <>
      {progress && (
        <ProgressSteps
          title={`Printing “${cover.name}”`}
          steps={steps}
          current={progress.step}
          done={progress.done}
          total={progress.total}
          note="Large decks with many images take a few seconds. Please keep the app open."
        />
      )}
      {/* while printing, only the progress shows */}
      {!progress && (
        <Modal
          title={`Print “${cover.name}”`}
          onClose={onClose}
          footer={<DialogButtons onCancel={onClose} onConfirm={() => void prepare()} confirmLabel="Save as PDF…" />}
        >
          <p className="muted">
            A study sheet with {plural(total, 'card')}
            {'deck' in printed ? subtreeIds(decks, printed.deck.id).size > 1 && ', including the subdecks' : ` from ${plural(roots.length, 'deck')} in this folder`}.
            Each card has three boxes to tick off when you knew it.
          </p>
          <div className="design-picker" role="radiogroup" aria-label="Design">
            {DESIGNS.map((d) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={options.design === d.id}
                className={`design-choice ${options.design === d.id ? 'selected' : ''}`}
                onClick={() => set({ design: d.id })}
              >
                <span className={`design-thumb thumb-${d.id} ${options.colors}`} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <b>{d.label}</b>
                <span className="muted small">{d.hint}</span>
              </button>
            ))}
          </div>
          <div className={styles.options}>
            <SettingRow label="Answers">
              <Segmented
                value={options.answers}
                onChange={(answers) => set({ answers })}
                options={[
                  ['below', 'Below each question'],
                  ['end', 'At the end (self-test)']
                ]}
              />
            </SettingRow>
            {cardTypes.on && (
              <SettingRow label="Cards">
                <Segmented
                  value={options.asked}
                  onChange={(asked) => set({ asked })}
                  options={[
                    ['qa', 'Question & answer'],
                    ['quiz', 'Quiz to tick']
                  ]}
                />
              </SettingRow>
            )}
            {options.asked === 'quiz' && (
              <p className="muted small">
                Cards with other types (multiple choice, matching, …) become tasks to tick, match or fill in on paper; the
                others stay question and answer.
              </p>
            )}
            <SettingRow label="Colors">
              <Segmented
                value={options.colors}
                onChange={(colors) => set({ colors })}
                options={[
                  ['color', 'Color'],
                  ['bw', 'Black & white']
                ]}
              />
            </SettingRow>
          </div>
        </Modal>
      )}
      {sheet && createPortal(<PrintSheet ref={sheetRef} cover={cover} sections={sheet} options={options} />, document.body)}
    </>
  )
}

function PrintSheet({
  ref,
  cover,
  sections,
  options: { design, answers, colors, asked }
}: {
  ref: Ref<HTMLDivElement>
  cover: Cover
  sections: Section[]
  options: PrintOptions
}) {
  const total = sections.reduce((n, s) => n + s.cards.length, 0)
  const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  const cheer = CHEERS[cover.seed % CHEERS.length]
  const { parents } = cover
  let number = 0
  /** In a quiz, the type a card is printed as; null prints it as question and answer. */
  const quizOf = (card: CardRecord) => (asked === 'quiz' ? printedVariant(card.variants) : null)

  return (
    <div className={`print-sheet design-${design} ${colors}`} ref={ref}>
      <section className="print-cover">
        <div className="blob one" />
        <div className="blob two" />
        <div className="blob three" />
        <div className="cover-emoji">{cover.icon}</div>
        {parents.length > 0 && <p className="cover-path">{parents.join(' › ')}</p>}
        <h1>{cover.name}</h1>
        <p className="cover-cheer">{cheer}</p>
        <div className="cover-chips">
          <span><i className="emoji">🃏</i> {plural(total, 'card')}</span>
          {sections.length > 1 && <span><i className="emoji">🗂️</i> {plural(sections.length, 'topic')}</span>}
          <span><i className="emoji">📅</i> {date}</span>
        </div>
        {sections.length > 1 && (
          <ol className={`cover-topics ${sections.length > 12 ? 'many' : ''}`} style={coverColumns(sections.length)}>
            {sections.map((s, i) => (
              <li key={s.deck.id} style={{ '--c': COLORS[i % COLORS.length] } as CSSProperties}>
                <span className="dot" />
                <span>{s.deck.icon && <i className="emoji">{s.deck.icon} </i>}{s.deck.name}</span>
                <span className="count">{s.cards.length}</span>
                {/* its page, filled in where the PDF is made (native/pdf/main.swift); empty elsewhere */}
                <span className="topic-page" data-page-of={topicMark(s.deck.id)} />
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
              {/* only with a table of contents on the cover, which needs the pages */}
              {sections.length > 1 && (
                <span className="page-mark" data-page-mark aria-hidden="true">
                  {topicMark(s.deck.id)}
                </span>
              )}
              <span className="topic-emoji">{s.deck.icon ?? ['🌈', '🚀', '🍀', '🎈', '🦄', '🌻'][i % 6]}</span>
              <div>
                {/* where a deeper subdeck sits below the printed deck */}
                {s.under.length > 0 && <p>{s.under.join(' › ')}</p>}
                <h2>{s.deck.name}</h2>
              </div>
              <span className="topic-count">{plural(s.cards.length, 'card')}</span>
            </header>
            {s.cards.map((card) => {
              number++
              const quiz = quizOf(card)
              return (
                <article className="print-card" key={card.id}>
                  <span className="card-number">{number}</span>
                  <div className="card-body">
                    {quiz ? <PrintQuiz variant={quiz} front={card.front} seed={String(card.id)} /> : <CardContent content={card.front} side="front" />}
                    {answers === 'below' && (
                      <div className="card-a">
                        {quiz && <QuizKey variant={quiz} seed={String(card.id)} />}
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
                {s.cards.map((card, j) => {
                  const quiz = quizOf(card)
                  return (
                    <div className="key-row" key={card.id}>
                      <span className="card-number">{first + j}</span>
                      <div className={quizKeyStyles.keyBody}>
                        {quiz && <QuizKey variant={quiz} seed={String(card.id)} />}
                        <CardContent content={card.back} side="back" />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )
      })}
      <p className="print-end">🎉 That’s all {plural(total, 'card')} — well done!</p>
    </div>
  )
}
