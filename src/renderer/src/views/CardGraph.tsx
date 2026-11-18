import { useEffect, useMemo, useRef, useState } from 'react'
import { WORDS_METHOD, type CardGraphResult, type CardRecord, type GraphMethod, type GraphProgress, type TopicSize } from '../../../shared/api'
import { BrainLoader } from '../components/BrainLoader'
import { CardStudy, type StudyMode } from '../components/CardStudy'
import { FitIcon, ZoomInIcon, ZoomOutIcon } from '../components/Icons'
import { IgnoredWordsDialog } from '../components/IgnoredWordsDialog'
import { Modal } from '../components/Modal'
import { DialogButtons, IconButton, Segmented } from '../components/ui'
import styles from '../css/CardGraph.module.css'
import { topicColor } from '../graph/mapScene'
import { GRAPH_VIEWS, readView, viewOf } from '../graph/registry'
import type { GraphView, Recent, Strengths } from '../graph/scene'
import { createStage, ZOOM_STEP, type Stage } from '../graph/stage'
import { useLoad } from '../hooks'
import { readWords } from '../ignoredWords'
import { useSetting } from '../settings'
import type { Notify } from '../util'

// The card graph's page: the graph on a canvas, in the view the user chose (graph/registry.ts has the views,
// graph/stage.ts shows the chosen one's scene), and beside it how the cards are compared and the list of topics.
// Clicking a topic zooms to it, clicking a card practises it and the rest of its topic.

/** How long the canvas takes to fade out before another view shows, in milliseconds (the same as in the styles). */
const FADE_MS = 120


/** How far making the graph is, from 0 to 1; undefined while that is not known. */
const progressShare = (progress: GraphProgress | null): number | undefined => (progress?.total ? progress.done / progress.total : undefined)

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
  // the topics' colors in the list: as in the view shown
  const [colorOf, setColorOf] = useState<(topic: number) => string>(() => topicColor)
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
  // how the graph is shown (kept across openings)
  const [viewId, setViewId] = useSetting('graphView', readView)
  const view = viewOf(viewId)
  // whether the view may move by itself (kept across openings)
  const [motion, setMotion] = useSetting('graphMotion', (stored) => stored !== false)
  // whether the cards are drawn by how well they are remembered, in a view that can (kept across openings)
  const [glow, setGlow] = useSetting('graphGlow', (stored) => stored !== false)
  // counts the answers given from here: each changes how well a card is remembered
  const [answers, setAnswers] = useState(0)
  const strengthsById = useLoad(() => window.api.cardStrengths(deckId), [deckId, answers], notify)
  const strengths = useMemo(() => (strengthsById ? new Map(Object.entries(strengthsById).map(([id, strength]) => [Number(id), strength])) : null), [strengthsById])
  // the cards answered in the last days, which sparkle: also those answered from here
  const recentById = useLoad(() => window.api.recentAnswers(deckId), [deckId, answers], notify)
  const recent = useMemo(() => (recentById ? new Map(Object.entries(recentById).map(([id, at]) => [Number(id), at])) : null), [recentById])
  // counts the times the user asked to lay the topics out anew, in each view
  const [rearranged, setRearranged] = useState<Record<string, number>>({})

  if (!graph) {
    return (
      <div className={`${styles.empty} ${styles.palette}`}>
        <BrainLoader text={progressText(progress)} share={progressShare(progress)} />
      </div>
    )
  }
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
    <div className={`${styles.root} ${styles.palette}`}>
      <GraphCanvas
        deckId={deckId}
        graph={graph}
        view={view}
        onView={setViewId}
        selected={selected}
        bundled={bundled}
        motion={motion}
        strengths={glow && view.strengths ? strengths : null}
        recent={glow && view.strengths ? recent : null}
        variant={rearranged[view.id] ?? 0}
        onOpenCard={study}
        onColors={(color) => setColorOf(() => color)}
      />
      {working && (
        <div className={styles.working}>
          <BrainLoader small text={progressText(progress)} share={progressShare(progress)} />
        </div>
      )}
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
        <CardStudy
          ids={studying}
          mode={mode}
          onEdit={onEditCard}
          onAnswered={() => {
            setAnswers((count) => count + 1)
            onAnswered()
          }}
          onClose={() => setStudying(null)}
          notify={notify}
        />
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
        <div className={styles.setting} title="How finely the cards are split into topics. Topics keep their colors and places as far as they stay the same.">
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
        {view.bundling && (
          <label className={styles.bundle} title="Draw the links between two topics together, as one strand through both topics' middles">
            <input type="checkbox" checked={bundled} onChange={(e) => setBundled(e.target.checked)} />
            Bundle links
          </label>
        )}
        {view.motion && (
          <label className={styles.bundle} title="Impulses travel along the links while the page is open. Without it the graph only moves when you move it.">
            <input type="checkbox" checked={motion} onChange={(e) => setMotion(e.target.checked)} />
            Animate
          </label>
        )}
        {view.strengths && (
          <label className={styles.bundle} title="Cards, topics and lobes are colored by how well you remember their cards now: the probability of recalling each, from your answers. What you know well is solid, what you do not is glassy, and the cards you answered in the last three days sparkle.">
            <input type="checkbox" checked={glow} onChange={(e) => setGlow(e.target.checked)} />
            Glow by memory
          </label>
        )}
        {view.strengths && glow && (
          <div className={styles.legend}>
            <span className={styles.legendItem}>
              <span className={`${styles.legendDot} ${styles.legendStrong}`} />
              remembered
            </span>
            <span className={styles.legendItem}>
              <span className={`${styles.legendDot} ${styles.legendFading}`} />
              fading
            </span>
            <span className={styles.legendItem}>
              <span className={`${styles.legendDot} ${styles.legendNew}`} />
              new
            </span>
            <span className={styles.legendItem}>
              <span className={styles.legendSpark} aria-hidden="true">
                ✦
              </span>
              learned lately
            </span>
          </div>
        )}
        <button
          className={styles.panelButton}
          onClick={() => setEditingWords(true)}
          title="Words left out of topic names and of comparing cards by words, e.g. course names"
        >
          Ignored words{ignoredWords.length ? ` (${ignoredWords.length})` : ''}…
        </button>
        <button
          className={styles.panelButton}
          onClick={() => setRearranged((counts) => ({ ...counts, [view.id]: (counts[view.id] ?? 0) + 1 }))}
          title="The topics keep their places between openings. This lays them out anew in this view, as if the graph were new."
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
            <span className={styles.swatch} style={{ background: colorOf(t.id) }} />
            <span className={styles.topicWords}>{t.words.join(', ')}</span>
            <span className={styles.topicCount}>{t.size}</span>
          </button>
        ))}
      </aside>
    </div>
  )
}

function GraphCanvas({
  deckId,
  graph,
  view,
  onView,
  selected,
  bundled,
  motion,
  strengths,
  recent,
  variant,
  onOpenCard,
  onColors
}: {
  deckId: number | null
  graph: CardGraphResult
  view: GraphView
  onView: (id: string) => void
  selected: number | null
  bundled: boolean
  /** Whether the view may move by itself. */
  motion: boolean
  /** How well each card is remembered, when the view is to show it. */
  strengths: Strengths | null
  /** The cards answered recently, when the view is to show them. */
  recent: Recent | null
  /** Changes when the user asks to lay the topics out anew in this view, instead of from where they were. */
  variant: number
  onOpenCard: (id: number) => void
  /** Called with the topics' colors in the view shown, for the list beside it. */
  onColors: (color: (topic: number) => string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  // names what the pointer is over: the stage fills and moves it, without rendering this component
  const tipRef = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const bundledRef = useRef(bundled)
  const strengthsRef = useRef(strengths)
  const recentRef = useRef(recent)
  // each graph's finished layouts by view, so that switching back to a view shows it at once
  const layouts = useRef(new WeakMap<CardGraphResult, Map<string, { variant: number; layout: unknown }>>())
  // the variant each view was last laid out with: a new one means the user asked to lay it out anew
  const lastVariant = useRef<Record<string, number>>({})
  const shownView = useRef<string | null>(null)
  // what is shown now, to remember its places when the user moves a topic by hand
  const shown = useRef<{ view: GraphView; layout: unknown; graph: CardGraphResult; deckId: number | null } | null>(null)
  // while a large graph is being laid out
  const [laying, setLaying] = useState(false)
  // while the view before fades out
  const [fading, setFading] = useState(false)
  // the latest callback, so that a new one does not lay the graph out again
  const openCard = useRef(onOpenCard)
  const colors = useRef(onColors)
  useEffect(() => {
    openCard.current = onOpenCard
    colors.current = onColors
  })

  // the stage lives as long as the canvas; the effects below show it the graph
  useEffect(() => {
    const made = createStage(canvasRef.current!, {
      onOpenCard: (id) => openCard.current(id),
      tip: tipRef.current!,
      overlay: overlayRef.current!,
      onMoved: () => {
        const now = shown.current
        if (!now) return
        window.api.saveGraphPositions(now.deckId, now.graph.method, now.view.id, now.view.positions(now.layout)).catch((e: unknown) => console.error('Card graph:', e))
        // a lobe put elsewhere may have another color
        colors.current((topic) => now.view.topicColor(now.layout, topic))
      }
    })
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
    stage.current?.setMotion(motion)
  }, [motion])

  useEffect(() => {
    strengthsRef.current = strengths
    recentRef.current = recent
    stage.current?.invalidate()
  }, [strengths, recent])

  useEffect(() => {
    stage.current?.focus(selected)
  }, [selected])

  useEffect(() => {
    let frame = 0
    let timer = 0
    const began = performance.now()
    const switching = shownView.current !== null && shownView.current !== view.id
    if (switching) setFading(true)
    const reveal = (layout: unknown): void => {
      const show = (): void => {
        shownView.current = view.id
        shown.current = { view, layout, graph, deckId }
        stage.current?.show(view.scene(layout, graph, { bundled: () => bundledRef.current, strengths: () => strengthsRef.current, recent: () => recentRef.current }))
        colors.current((topic) => view.topicColor(layout, topic))
        setFading(false)
      }
      // another view: once the one before has faded out
      if (switching) timer = window.setTimeout(show, Math.max(0, FADE_MS - (performance.now() - began)))
      else show()
    }
    const known = layouts.current.get(graph)?.get(view.id)
    if (known?.variant === variant) {
      reveal(known.layout)
      return () => clearTimeout(timer)
    }
    // from where the topics lay last time in this view, unless the user asked to lay them out anew
    const fresh = variant !== (lastVariant.current[view.id] ?? 0)
    lastVariant.current[view.id] = variant
    const start = fresh ? {} : (graph.positions[view.id] ?? {})
    // a large graph is laid out a few milliseconds per frame, so the window stays responsive meanwhile
    const steps = view.layout(graph, start, fresh ? variant : 0)
    const work = (): void => {
      const until = performance.now() + 12
      for (;;) {
        const step = steps.next()
        if (step.done) {
          setLaying(false)
          const ofGraph = layouts.current.get(graph) ?? new Map<string, { variant: number; layout: unknown }>()
          layouts.current.set(graph, ofGraph.set(view.id, { variant, layout: step.value }))
          // remembered for the next time, when the topics moved
          const positions = view.positions(step.value)
          if (JSON.stringify(positions) !== JSON.stringify(start)) {
            window.api.saveGraphPositions(deckId, graph.method, view.id, positions).catch((e: unknown) => console.error('Card graph:', e))
          }
          reveal(step.value)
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
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [graph, view, variant, deckId])

  return (
    <div className={styles.canvasArea}>
      <canvas ref={canvasRef} className={`${styles.canvas} ${fading ? styles.canvasFading : ''}`} tabIndex={0} aria-label="Card graph" />
      <canvas ref={overlayRef} className={`${styles.overlay} ${fading ? styles.canvasFading : ''}`} aria-hidden="true" />
      <div className={styles.toolbar}>
        {GRAPH_VIEWS.length > 1 && (
          <Segmented small label="View" value={view.id} options={GRAPH_VIEWS.map((v): [string, string] => [v.id, v.label])} onChange={onView} />
        )}
        <div className={styles.tools}>
          <IconButton className={styles.tool} icon={<ZoomOutIcon />} title="Zoom out (−)" onClick={() => stage.current?.zoomBy(1 / ZOOM_STEP)} />
          <IconButton className={styles.tool} icon={<ZoomInIcon />} title="Zoom in (+)" onClick={() => stage.current?.zoomBy(ZOOM_STEP)} />
          <IconButton className={styles.tool} icon={<FitIcon />} title="Show all (0)" onClick={() => stage.current?.fit()} />
        </div>
      </div>
      <div className={styles.status}>
        {graph.nodes.length} cards · {graph.edges.length} links
      </div>
      {laying && (
        <div className={styles.working}>
          <BrainLoader small text="Laying out topics…" />
        </div>
      )}
      <div ref={tipRef} className={styles.tooltip} hidden />
    </div>
  )
}
