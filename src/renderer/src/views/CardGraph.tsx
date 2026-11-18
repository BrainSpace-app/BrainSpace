import { useEffect, useRef, useState } from 'react'
import { WORDS_METHOD, type CardGraphResult, type CardRecord, type GraphMethod, type GraphProgress, type TopicSize } from '../../../shared/api'
import { CardStudy, type StudyMode } from '../components/CardStudy'
import { IgnoredWordsDialog } from '../components/IgnoredWordsDialog'
import { Modal } from '../components/Modal'
import { DialogButtons, Segmented } from '../components/ui'
import styles from '../css/CardGraph.module.css'
import { mapScene, topicColor } from '../graph/mapScene'
import { createStage, type Stage } from '../graph/stage'
import { discPositions, layoutSteps } from '../graphLayout'
import { useLoad } from '../hooks'
import { readWords } from '../ignoredWords'
import { useSetting } from '../settings'
import type { Notify } from '../util'

// The card graph's page: the graph on a canvas (graph/stage.ts shows a scene of it, graph/mapScene.ts the map), and
// beside it how the cards are compared and the list of topics. Clicking a topic zooms to it, clicking a card
// practises it and the rest of its topic.


const megabytes = (bytes: number): string => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${Math.round(bytes / 1e6)} MB`)

/** What making the graph is doing now. */
function progressText(progress: GraphProgress | null): string {
  if (!progress) return 'Comparing cards…'
  const share = progress.total ? Math.round((100 * progress.done) / progress.total) : 0
  return progress.phase === 'model'
    ? `Downloading the model… ${share}%`
    : `Comparing cards… ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`
}

export function CardGraph({
  deckId,
  onEditCard,
  onAnswered,
  notify
}: {
  deckId: number | null
  onEditCard: (card: CardRecord) => void
  /** After a card was answered in practice mode. */
  onAnswered: () => void
  notify: Notify
}) {
  // how cards are compared: by words, or a plug-in's method (kept across openings)
  const [method, setMethod] = useSetting('graphMethod', (stored) => (typeof stored === 'string' ? stored : WORDS_METHOD))
  // how finely the cards are split into topics (kept across openings)
  const [topicSize, setTopicSize] = useSetting<TopicSize>('graphTopicSize', (stored) =>
    stored === 'large' || stored === 'small' ? stored : 'medium'
  )
  // words to leave out, e.g. course names (kept across openings)
  const [ignoredWords, setIgnoredWords] = useSetting('graphIgnoredWords', readWords)
  const [editingWords, setEditingWords] = useState(false)
  const ignoredKey = ignoredWords.join('\n')
  const graph = useLoad(
    () => window.api.cardGraph(deckId, method, { topicSize, ignoredWords }),
    // the words by their content, not the array
    [deckId, method, topicSize, ignoredKey],
    notify
  )
  // again after each graph: making one may have downloaded a model, so that method no longer asks
  const methods = useLoad(() => window.api.cardGraphMethods(), [graph?.method], notify)
  // a plug-in removed since it was chosen: back to words, else every opening would fail with it
  useEffect(() => {
    if (methods && !methods.some((m) => m.id === method)) setMethod(WORDS_METHOD)
  }, [methods, method, setMethod])
  const [progress, setProgress] = useState<GraphProgress | null>(null)
  // a method that downloads its model first, until the user agreed
  const [asking, setAsking] = useState<GraphMethod | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  useEffect(() => window.api.onGraphProgress(setProgress), [])
  useEffect(() => setProgress(null), [graph])
  useEffect(() => {
    if (graph?.notice) notify(graph.notice, 'error')
  }, [graph, notify])
  // the cards being practised: the clicked one, then the rest of its topic
  const [studying, setStudying] = useState<number[] | null>(null)
  // explore by default: answering cards from here changes when they are due, so that is a choice
  const [mode, setMode] = useState<StudyMode>('explore')
  // links between topics drawn together into strands (kept across openings)
  const [bundled, setBundled] = useSetting('graphBundled', (stored) => stored !== false)
  // counts the times the user asked to lay the topics out anew
  const [rearranged, setRearranged] = useState(0)

  if (!graph) return <div className={styles.empty}>{progressText(progress)}</div>
  if (graph.nodes.length === 0) return <div className={styles.empty}>No cards yet</div>

  const study = (id: number): void => {
    const topic = graph.nodes.find((n) => n.id === id)?.topic ?? null
    const others = topic === null ? [] : graph.nodes.filter((n) => n.topic === topic && n.id !== id).map((n) => n.id)
    setStudying([id, ...others])
  }

  const choose = (id: string): void => {
    const chosen = methods?.find((m) => m.id === id)
    if (chosen && !chosen.ready && chosen.download > 0) setAsking(chosen)
    else setMethod(id)
  }
  // the graph shown may still be the one of the method before, while the new one is made
  const working = progress !== null || (graph.method !== method && !graph.notice)

  return (
    <div className={styles.root}>
      <GraphCanvas deckId={deckId} graph={graph} selected={selected} bundled={bundled} rearranged={rearranged} onOpenCard={study} />
      {working && <div className={styles.working}>{progressText(progress)}</div>}
      {asking && (
        <Modal
          title={`Download ${asking.label}?`}
          onClose={() => setAsking(null)}
          footer={
            <DialogButtons
              onCancel={() => setAsking(null)}
              confirmLabel="Download"
              onConfirm={() => {
                setMethod(asking.id)
                setAsking(null)
              }}
            />
          }
        >
          <p>
            Comparing cards this way needs a model, which is downloaded once ({megabytes(asking.download)}). The cards
            are compared on this computer: their text is not sent anywhere.
          </p>
        </Modal>
      )}
      {editingWords && (
        <IgnoredWordsDialog
          words={ignoredWords}
          onClose={() => setEditingWords(false)}
          onSave={(words) => {
            setIgnoredWords(words)
            setEditingWords(false)
          }}
        />
      )}
      {studying && (
        <CardStudy ids={studying} mode={mode} onEdit={onEditCard} onAnswered={onAnswered} onClose={() => setStudying(null)} notify={notify} />
      )}
      <aside className={styles.topics}>
        {methods && methods.length > 1 && (
          <label className={styles.method}>
            Compare by
            <select value={methods.some((m) => m.id === method) ? method : WORDS_METHOD} onChange={(e) => choose(e.target.value)}>
              {methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className={styles.mode} title="Explore: look at cards without recording anything. Practice: answer them, which sets when they are due next.">
          <Segmented<StudyMode> value={mode} options={[['explore', 'Explore'], ['practice', 'Practice']]} onChange={setMode} />
        </div>
        <div className={styles.topicSize} title="How finely the cards are split into topics. Topics keep their colors and places as far as they stay the same.">
          Topic size
          <Segmented<TopicSize>
            value={topicSize}
            options={[
              ['large', 'Large'],
              ['medium', 'Medium'],
              ['small', 'Small']
            ]}
            onChange={setTopicSize}
          />
        </div>
        <label className={styles.bundle} title="Draw the links between two topics together, as one strand through both topics' middles">
          <input type="checkbox" checked={bundled} onChange={(e) => setBundled(e.target.checked)} />
          Bundle links
        </label>
        <button
          className={styles.rearrange}
          onClick={() => setEditingWords(true)}
          title="Words left out of topic names and of comparing cards by words, e.g. course names"
        >
          Ignored words{ignoredWords.length ? ` (${ignoredWords.length})` : ''}…
        </button>
        <button
          className={styles.rearrange}
          onClick={() => setRearranged((n) => n + 1)}
          title="The topics keep their places between openings. This lays them out anew, as if the graph were new."
        >
          Rearrange
        </button>
        <h3 className={styles.topicsTitle}>{graph.topics.length} topics</h3>
        {graph.topics.map((t) => (
          <button
            key={t.id}
            className={`${styles.topic} ${selected === t.id ? styles.topicActive : ''}`}
            onClick={() => setSelected(selected === t.id ? null : t.id)}
          >
            <span className={styles.swatch} style={{ background: topicColor(t.id) }} />
            <span className={styles.topicWords}>{t.words.join(', ')}</span>
            <span className={styles.topicSize}>{t.size}</span>
          </button>
        ))}
      </aside>
    </div>
  )
}

function GraphCanvas({
  deckId,
  graph,
  selected,
  bundled,
  rearranged,
  onOpenCard
}: {
  deckId: number | null
  graph: CardGraphResult
  selected: number | null
  bundled: boolean
  /** Changes when the user asks to lay the topics out anew, instead of from where they were. */
  rearranged: number
  onOpenCard: (id: number) => void
}) {
  const laidOutFresh = useRef(rearranged)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stage = useRef<Stage | null>(null)
  const bundledRef = useRef(bundled)
  const [hover, setHover] = useState<{ text: string; x: number; y: number } | null>(null)
  // while a large graph is being laid out
  const [laying, setLaying] = useState(false)
  // the latest callback, so that a new one does not lay the graph out again
  const openCard = useRef(onOpenCard)
  useEffect(() => {
    openCard.current = onOpenCard
  })

  // the stage lives as long as the canvas; the effects below show it the graph
  useEffect(() => {
    const made = createStage(canvasRef.current!, { onOpenCard: (id) => openCard.current(id), onTip: setHover })
    stage.current = made
    return () => {
      made.destroy()
      stage.current = null
    }
  }, [])

  useEffect(() => {
    bundledRef.current = bundled
    stage.current?.invalidate()
  }, [bundled])

  useEffect(() => {
    stage.current?.focus(selected)
  }, [selected])

  useEffect(() => {
    // from where the discs lay last time, unless the user asked to lay them out anew
    const fresh = rearranged !== laidOutFresh.current
    laidOutFresh.current = rearranged
    const start = fresh ? {} : (graph.positions.map ?? {})
    // a large graph is laid out a few milliseconds per frame, so the window stays responsive meanwhile
    const steps = layoutSteps(graph, start, fresh ? rearranged : 0)
    let frame = 0
    const work = (): void => {
      const until = performance.now() + 12
      for (;;) {
        const step = steps.next()
        if (step.done) {
          setLaying(false)
          // remembered for the next time, when the discs moved
          const positions = discPositions(step.value)
          if (JSON.stringify(positions) !== JSON.stringify(start)) {
            window.api.saveGraphPositions(deckId, graph.method, 'map', positions).catch((e: unknown) => console.error('Card graph:', e))
          }
          stage.current?.show(mapScene(step.value, graph, { bundled: () => bundledRef.current }))
          return
        }
        if (performance.now() > until) {
          setLaying(true)
          frame = requestAnimationFrame(work)
          return
        }
      }
    }
    work()
    // the graph shown before stays until the new one is laid out
    return () => cancelAnimationFrame(frame)
  }, [graph, rearranged, deckId])

  return (
    <div className={styles.canvasArea}>
      <canvas ref={canvasRef} className={styles.canvas} />
      <div className={styles.status}>
        {graph.nodes.length} cards · {graph.edges.length} links
      </div>
      {laying && <div className={styles.working}>Laying out topics…</div>}
      {hover && (
        <div className={styles.tooltip} style={{ left: hover.x + 12, top: hover.y + 12 }}>
          {hover.text}
        </div>
      )}
    </div>
  )
}
