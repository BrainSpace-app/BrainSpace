import { useEffect, useMemo, useRef, useState } from 'react'
import { ScanIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react'
import { WORDS_METHOD, type CardGraphResult, type CardRecord, type DeckInfo, type GraphMethod, type GraphProgress, type GraphScope, type TopicSize } from '../../../shared/api'
import { BrainLoader } from '../components/BrainLoader'
import { CardStudy, type StudyMode } from '../components/CardStudy'
import { IgnoredWordsDialog } from '../components/IgnoredWordsDialog'
import { Modal } from '../components/Modal'
import { Switch } from '../components/shadcn/switch'
import { ToggleGroup, ToggleGroupItem } from '../components/shadcn/toggle-group'
import { DialogButtons, IconButton, Segmented } from '../components/ui'
import styles from '../css/CardGraph.module.css'
import { deckLook } from '../graph/deckLook'
import { topicColor } from '../graph/mapScene'
import { GRAPH_VIEWS, readView, viewOf } from '../graph/registry'
import { graphCounts, type DeckLook, type GraphView, type Recent, type Scene, type Strengths } from '../graph/scene'
import { createStage, ZOOM_STEP, type Stage } from '../graph/stage'
import { useLoad } from '../hooks'
import { readWords } from '../ignoredWords'
import { PluginNode, PluginView } from '../plugins/PluginBoundary'
import { useHostFor } from '../plugins/host'
import { useContributions } from '../plugins/registry'
import { useSetting } from '../settings'
import { plural, type Notify } from '../util'
import type { PluginGraphData } from '../../../shared/pluginUi'


/** ms, as the fade in CardGraph.module.css */
const FADE_MS = 120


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

const BUILT_IN_VIEW = 'graph'

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

const frozenGraph = (graph: CardGraphResult): PluginGraphData =>
  deepFreeze(structuredClone({ nodes: graph.nodes, edges: graph.edges, topics: graph.topics, groups: graph.groups, method: graph.method }))

export function CardGraph({
  deckId,
  folder,
  onOpenNote,
  decks,
  onEditCard,
  onAnswered,
  notify
}: {
  deckId: GraphScope
  folder?: string
  onOpenNote: (path: string) => void
  decks: DeckInfo[]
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
  const [showNotes, setShowNotes] = useSetting('graphNotes', (stored) => stored !== false)
  const [editingWords, setEditingWords] = useState(false)
  const ignoredKey = ignoredWords.join('\n')
  // a list of decks is the same graph while it lists the same decks
  const scopeKey = JSON.stringify(deckId)
  const scopeIds = useMemo(() => (deckId === null ? null : typeof deckId === 'number' ? [deckId] : [...deckId]), [scopeKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const graph = useLoad(
    () => window.api.cardGraph(JSON.parse(scopeKey) as GraphScope, method, { topicSize, ignoredWords, showNotes, folder }),
    // the words by their content, not the array
    [scopeKey, method, topicSize, ignoredKey, showNotes, folder],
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
  const [selectedCard, setSelectedCard] = useState<number | null>(null)
  const pluginViews = useContributions('graphView')
  const hostFor = useHostFor()
  const [pluginView, setPluginView] = useState(BUILT_IN_VIEW)
  const activeView = pluginViews.find((v) => `${v.pluginId}/${v.item.id}` === pluginView)
  const pluginGraph = useMemo(() => (graph && activeView ? frozenGraph(graph) : null), [graph, activeView])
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
  const [viewId, setViewId] = useSetting('graphView', readView)
  const view = viewOf(viewId)
  const [motion, setMotion] = useSetting('graphMotion', (stored) => stored !== false)
  const [glow, setGlow] = useSetting('graphGlow', (stored) => stored !== false)
  // strengths and recent answers are loaded again after each answer given here
  const [answers, setAnswers] = useState(0)
  const strengthsById = useLoad(() => window.api.cardStrengths(deckId), [deckId, answers], notify)
  const strengths = useMemo(() => (strengthsById ? new Map(Object.entries(strengthsById).map(([id, strength]) => [Number(id), strength])) : null), [strengthsById])
  const recentById = useLoad(() => window.api.recentAnswers(deckId), [deckId, answers], notify)
  const recent = useMemo(() => (recentById ? new Map(Object.entries(recentById).map(([id, at]) => [Number(id), at])) : null), [recentById])
  const [rearranged, setRearranged] = useState<Record<string, number>>({})
  // anew only when an icon or the decks' tree changes, not with each count after an answer
  const lookKey = decks.map((d) => `${d.id}:${d.parentId ?? ''}:${d.icon ?? ''}`).join('\n')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const look = useMemo(() => deckLook(decks, typeof deckId === 'number' ? deckId : null), [lookKey, deckId])

  if (!graph) {
    return (
      <div className={styles.empty}>
        <BrainLoader text={progressText(progress)} share={progressShare(progress)} />
      </div>
    )
  }
  const notesToggle = typeof deckId !== 'number' && (
    <label className={styles.bundle}>
      <Switch checked={showNotes} onCheckedChange={setShowNotes} />
      Show notes
    </label>
  )
  if (!graph.nodes.length) return <div className={styles.empty}><div>No cards yet{notesToggle}</div></div>

  const topicNotes = new Map<number, number>()
  let notes = 0
  for (const node of graph.nodes) {
    if (node.kind !== 'note') continue
    notes++
    if (node.topic !== null) topicNotes.set(node.topic, (topicNotes.get(node.topic) ?? 0) + 1)
  }

  const study = (id: number): void => {
    const topic = graph.nodes.find((n) => n.kind === 'card' && n.id === id)?.topic ?? null
    const others = topic === null ? [] : graph.nodes.flatMap((n) => n.kind === 'card' && n.topic === topic && n.id !== id ? [n.id] : [])
    setStudying([id, ...others])
  }

  const selectCard = (id: number): void => {
    const node = graph.nodes.find((n) => n.kind === 'card' && n.id === id)
    if (!node) return
    setSelectedCard(id)
    setSelected(node.topic)
    study(id)
  }

  const editCard = (id: number): void => {
    window.api.getCard(id).then(onEditCard, (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'))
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
      {activeView && pluginGraph ? (
        <div className={styles.pluginView}>
          <PluginView
            key={pluginView}
            pluginId={activeView.pluginId}
            render={activeView.item.render}
            props={{
              graph: pluginGraph,
              deckIds: scopeIds,
              host: hostFor(activeView.pluginId),
              selectedCardId: selectedCard,
              onSelectCard: selectCard,
              onEditCard: editCard
            }}
          />
        </div>
      ) : (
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
          look={look}
          notes={notes}
          onOpenNote={onOpenNote}
          onOpenCard={study}
          onColors={(color) => setColorOf(() => color)}
        />
      )}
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
        {pluginViews.length > 0 && (
          <ToggleGroup
            type="single"
            className={styles.views}
            value={activeView ? pluginView : BUILT_IN_VIEW}
            aria-label="Graph view"
            onValueChange={(next) => next && setPluginView(next)}
          >
            <ToggleGroupItem value={BUILT_IN_VIEW}>Graph</ToggleGroupItem>
            {pluginViews.map(({ pluginId, item }) => (
              <ToggleGroupItem key={`${pluginId}/${item.id}`} value={`${pluginId}/${item.id}`}>
                <PluginNode pluginId={pluginId} node={item.icon} />
                {item.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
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
        {notesToggle}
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
        <h3 className={styles.topicsTitle}>{plural(graph.topics.length, 'topic')}</h3>
        {graph.topics.map((t) => (
          <button
            key={t.id}
            className={`${styles.topic} ${notes ? styles.mixedTopic : ''} ${selected === t.id ? styles.topicActive : ''}`}
            onClick={() => setSelected(selected === t.id ? null : t.id)}
          >
            <span className={styles.swatch} style={{ background: colorOf(t.id) }} />
            <span className={styles.topicWords}>{t.words.join(', ')}</span>
            <span className={styles.topicCount}>{notes ? graphCounts(t.size, topicNotes.get(t.id) ?? 0) : t.size}</span>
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
  look,
  notes,
  onOpenNote,
  onOpenCard,
  onColors
}: {
  deckId: GraphScope
  graph: CardGraphResult
  view: GraphView
  onView: (id: string) => void
  selected: number | null
  bundled: boolean
  motion: boolean
  strengths: Strengths | null
  recent: Recent | null
  /** Changes when the user asks to lay this view out anew. */
  variant: number
  look: DeckLook
  notes: number
  onOpenNote: (path: string) => void
  onOpenCard: (id: number) => void
  onColors: (color: (topic: number) => string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  // the stage fills and moves the tooltip itself, without rendering this component
  const tipRef = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const bundledRef = useRef(bundled)
  const strengthsRef = useRef(strengths)
  const recentRef = useRef(recent)
  // so that switching back to a view shows it at once
  const layouts = useRef(new WeakMap<CardGraphResult, Map<string, { variant: number; layout: unknown }>>())
  const lastVariant = useRef<Record<string, number>>({})
  const shownView = useRef<string | null>(null)
  const shown = useRef<{ view: GraphView; layout: unknown; graph: CardGraphResult; deckId: GraphScope; scene: Scene } | null>(null)
  // while a large graph is being laid out
  const [laying, setLaying] = useState(false)
  const [fading, setFading] = useState(false)
  // the latest callback, so that a new one does not lay the graph out again
  const openNote = useRef(onOpenNote)
  const openCard = useRef(onOpenCard)
  const colors = useRef(onColors)
  useEffect(() => {
    openNote.current = onOpenNote
    openCard.current = onOpenCard
    colors.current = onColors
  })

  useEffect(() => {
    const made = createStage(canvasRef.current!, {
      onOpenNote: (path) => openNote.current(path),
      onOpenCard: (id) => openCard.current(id),
      tip: tipRef.current!,
      overlay: overlayRef.current!,
      onMoved: () => {
        const now = shown.current
        if (!now) return
        window.api.saveGraphPositions(now.deckId, now.graph.method, now.view.id, now.view.positions(now.layout), now.graph.noteScope).catch((e: unknown) => console.error('Card graph:', e))
        // a lobe put elsewhere may have another color
        colors.current((topic) => now.scene.topicColor(topic))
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
        const scene = view.scene(layout, graph, { bundled: () => bundledRef.current, strengths: () => strengthsRef.current, recent: () => recentRef.current, look })
        shown.current = { view, layout, graph, deckId, scene }
        stage.current?.show(scene)
        colors.current((topic) => scene.topicColor(topic))
        setFading(false)
      }
      if (switching) timer = window.setTimeout(show, Math.max(0, FADE_MS - (performance.now() - began)))
      else show()
    }
    const known = layouts.current.get(graph)?.get(view.id)
    if (known?.variant === variant) {
      reveal(known.layout)
      return () => clearTimeout(timer)
    }
    const fresh = variant !== (lastVariant.current[view.id] ?? 0)
    lastVariant.current[view.id] = variant
    const start = fresh ? {} : (graph.positions[view.id] ?? {})
    // a few milliseconds per frame, so that the window stays responsive
    const steps = view.layout(graph, start, fresh ? variant : 0)
    const work = (): void => {
      const until = performance.now() + 12
      for (;;) {
        const step = steps.next()
        if (step.done) {
          setLaying(false)
          const ofGraph = layouts.current.get(graph) ?? new Map<string, { variant: number; layout: unknown }>()
          layouts.current.set(graph, ofGraph.set(view.id, { variant, layout: step.value }))
          const positions = view.positions(step.value)
          if (JSON.stringify(positions) !== JSON.stringify(start)) {
            window.api.saveGraphPositions(deckId, graph.method, view.id, positions, graph.noteScope).catch((e: unknown) => console.error('Card graph:', e))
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
  }, [graph, view, variant, deckId, look])

  return (
    <div className={styles.canvasArea}>
      <canvas ref={canvasRef} className={`${styles.canvas} ${fading ? styles.canvasFading : ''}`} tabIndex={0} aria-label="Card graph" />
      <canvas ref={overlayRef} className={`${styles.overlay} ${fading ? styles.canvasFading : ''}`} aria-hidden="true" />
      <div className={styles.toolbar}>
        {GRAPH_VIEWS.length > 1 && (
          <Segmented small label="View" value={view.id} options={GRAPH_VIEWS.map((v): [string, string] => [v.id, v.label])} onChange={onView} />
        )}
        <div className={styles.tools}>
          <IconButton className={styles.tool} icon={<ZoomOutIcon size={16} />} title="Zoom out (−)" onClick={() => stage.current?.zoomBy(1 / ZOOM_STEP)} />
          <IconButton className={styles.tool} icon={<ZoomInIcon size={16} />} title="Zoom in (+)" onClick={() => stage.current?.zoomBy(ZOOM_STEP)} />
          <IconButton className={styles.tool} icon={<ScanIcon size={16} />} title="Show all (0)" onClick={() => stage.current?.fit()} />
        </div>
      </div>
      <div className={styles.status}>
        {notes ? graphCounts(graph.nodes.length, notes) : `${graph.nodes.length} cards`} · {graph.edges.length} {graph.edges.length === 1 ? 'link' : 'links'}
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
