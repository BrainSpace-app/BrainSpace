import { useEffect, useMemo, useRef, useState } from 'react'
import { WORDS_METHOD, type CardGraphResult, type CardRecord, type GraphMethod, type GraphProgress, type TopicSize } from '../../../shared/api'
import { CardStudy, type StudyMode } from '../components/CardStudy'
import { IgnoredWordsDialog } from '../components/IgnoredWordsDialog'
import { Modal } from '../components/Modal'
import { ToggleGroup, ToggleGroupItem } from '../components/shadcn/toggle-group'
import { DialogButtons, Segmented } from '../components/ui'
import styles from '../css/CardGraph.module.css'
import { BUNDLE_STRENGTH, bundledPath, linkMiddles, strandWidth, type Point } from '../edgeBundles'
import {
  CARD_RADIUS,
  discPositions,
  groupOpenness,
  layoutCards,
  layoutSteps,
  LOOSE,
  openness,
  type Area,
  type Box,
  type Disc,
  type GraphLayout
} from '../graphLayout'
import { useLoad } from '../hooks'
import { readWords } from '../ignoredWords'
import { PluginNode, PluginView } from '../plugins/PluginBoundary'
import { useHostFor } from '../plugins/host'
import { useContributions } from '../plugins/registry'
import { useSetting } from '../settings'
import type { Notify } from '../util'
import type { PluginGraphData } from '../../../shared/pluginUi'

// The card graph: similar cards close together and linked, colored by topic. Like a map, in levels: zoomed out,
// each topic is a disc and the links between two topics one strand; a disc opens into its cards as it grows on
// screen (graphLayout.ts). Clicking a disc zooms to it, clicking a card practises it and the rest of its topic.
// Its design comes later.

/** Topics with fewer cards get no name in the graph (they are still in the list). */
const MIN_NAMED_TOPIC = 3
/**
 * The scene is drawn this share of the view larger on each side, so that panning only moves it (see `frame`). Its
 * memory grows with the square: at 0.2, about twice the view's (some 47 MB for a large window on a Retina screen).
 */
const LAYER_MARGIN = 0.2

/** How many strands between topics are drawn at most: the ones in view with the most links. */
const STRANDS = 200


const megabytes = (bytes: number): string => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${Math.round(bytes / 1e6)} MB`)

/** What making the graph is doing now. */
function progressText(progress: GraphProgress | null): string {
  if (!progress) return 'Comparing cards…'
  const share = progress.total ? Math.round((100 * progress.done) / progress.total) : 0
  return progress.phase === 'model'
    ? `Downloading the model… ${share}%`
    : `Comparing cards… ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`
}

/** A topic's color: hues spread by the golden angle, so neighbouring topic ids differ clearly. */
export const topicColor = (topic: number | null, alpha = 1): string =>
  topic === null || topic === LOOSE ? `hsla(0, 0%, 55%, ${alpha})` : `hsla(${(topic * 137.508) % 360}, 65%, 52%, ${alpha})`

/** A group of topics' color: a soft hue of its own, for the area under its topics. */
const groupColor = (group: number, alpha: number): string => `hsla(${(group * 137.508 + 200) % 360}, 35%, 55%, ${alpha})`

/** Room around a group's discs in its area, in world units. */
const AREA_PAD = 14

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const meets = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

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
  const [selectedCard, setSelectedCard] = useState<number | null>(null)
  const pluginViews = useContributions('graphView')
  const hostFor = useHostFor()
  const [view, setView] = useState(BUILT_IN_VIEW)
  const activeView = pluginViews.find((v) => `${v.pluginId}/${v.item.id}` === view)
  const pluginGraph = useMemo(() => (graph && activeView ? frozenGraph(graph) : null), [graph, activeView])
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

  const selectCard = (id: number): void => {
    const node = graph.nodes.find((n) => n.id === id)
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
            key={view}
            pluginId={activeView.pluginId}
            render={activeView.item.render}
            props={{
              graph: pluginGraph,
              host: hostFor(activeView.pluginId),
              selectedCardId: selectedCard,
              onSelectCard: selectCard,
              onEditCard: editCard
            }}
          />
        </div>
      ) : (
        <GraphCanvas deckId={deckId} graph={graph} selected={selected} bundled={bundled} rearranged={rearranged} onOpenCard={study} />
      )}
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
        {pluginViews.length > 0 && (
          <ToggleGroup
            type="single"
            className={styles.views}
            value={activeView ? view : BUILT_IN_VIEW}
            aria-label="Graph view"
            onValueChange={(next) => next && setView(next)}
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
  const draw = useRef<() => void>(() => {})
  const zoomTo = useRef<(topic: number) => void>(() => {})
  const selectedRef = useRef(selected)
  const bundledRef = useRef(bundled)
  const [hover, setHover] = useState<{ text: string; x: number; y: number } | null>(null)
  // while a large graph is being laid out
  const [laying, setLaying] = useState(false)
  // the latest callback, so that a new one does not lay the graph out again
  const openCard = useRef(onOpenCard)
  useEffect(() => {
    openCard.current = onOpenCard
  })

  useEffect(() => {
    bundledRef.current = bundled
    draw.current()
  }, [bundled])

  useEffect(() => {
    selectedRef.current = selected
    if (selected !== null) zoomTo.current(selected)
    draw.current()
  }, [selected])

  useEffect(() => {
    // from where the discs lay last time, unless the user asked to lay them out anew
    const fresh = rearranged !== laidOutFresh.current
    laidOutFresh.current = rearranged
    const start = fresh ? {} : graph.positions
    // a large graph is laid out a few milliseconds per frame, so the window stays responsive meanwhile
    const steps = layoutSteps(graph, start, fresh ? rearranged : 0)
    let frame = 0
    let stop = (): void => {}
    const work = (): void => {
      const until = performance.now() + 12
      for (;;) {
        const step = steps.next()
        if (step.done) {
          setLaying(false)
          // remembered for the next time, when the discs moved
          const positions = discPositions(step.value)
          if (JSON.stringify(positions) !== JSON.stringify(start)) {
            window.api.saveGraphPositions(deckId, graph.method, positions).catch((e: unknown) => console.error('Card graph:', e))
          }
          stop = show(step.value)
          return
        }
        if (performance.now() > until) {
          setLaying(true)
          frame = requestAnimationFrame(work)
          return
        }
      }
    }

    /** Draws the laid-out graph and handles pointer and wheel; returns what undoes that. */
    function show(layout: GraphLayout): () => void {
      const canvas = canvasRef.current!
      const screenContext = canvas.getContext('2d')!
      // the scene is drawn here, a margin larger than the view all round; the view shows a part of it (see `frame`)
      const layer = document.createElement('canvas')
      const context = layer.getContext('2d')!
      const discs = [...layout.discs.values()]
      const cardsById = new Map(graph.nodes.map((n) => [n.id, n]))
      const topicsById = new Map(graph.topics.map((t) => [t.id, t]))
      // larger topics are named first
      const bySize = [...discs].sort((a, b) => b.cards.length - a.cards.length || a.key - b.key)
      // where each disc's cards lie in it: laid out the first time the disc opens
      const offsets = new Map<number, Map<number, Point>>()
      const cardOffsets = (disc: Disc): Map<number, Point> => {
        let m = offsets.get(disc.key)
        if (!m) {
          m = layoutCards(disc, layout.inner.get(disc.key) ?? [])
          offsets.set(disc.key, m)
        }
        return m
      }
      /** A card's place: in its disc's middle while the disc is closed, moving out to its own as the disc opens. */
      const cardPoint = (id: number, open: number): Point => {
        const disc = layout.discs.get(layout.keyOf.get(id)!)!
        if (open <= 0) return disc
        return lerp(disc, { x: disc.x + cardOffsets(disc).get(id)!.x, y: disc.y + cardOffsets(disc).get(id)!.y }, open)
      }
      const topicName = (key: number): string => (key === LOOSE ? 'no similar cards' : (topicsById.get(key)?.words.slice(0, 2).join(' · ') ?? ''))
      const groupsById = new Map(graph.groups.map((g) => [g.id, g]))
      const groupsBySize = [...layout.groups.values()].sort((a, b) => (groupsById.get(b.id)?.size ?? 0) - (groupsById.get(a.id)?.size ?? 0) || a.id - b.id)
      const groupName = (id: number): string => groupsById.get(id)?.words.slice(0, 2).join(' · ') ?? ''

      // the view: pan and zoom, in CSS pixels; it fits the graph until the user pans or zooms
      const view = { x: 0, y: 0, k: 1 }
      let fitting = true
      // the strands with the most links first: only the strongest in view are drawn
      const byStrength = [...layout.pairs].sort((p, q) => q.edges.length - p.edges.length || p.a - q.a || p.b - q.b)
      let animation = 0

      /** Zooms and pans so that all discs are in view. */
      const fit = (): void => {
        const { width, height } = canvas.getBoundingClientRect()
        if (!discs.length || !width || !height) return
        const left = Math.min(...discs.map((d) => d.x - d.r))
        const right = Math.max(...discs.map((d) => d.x + d.r))
        const top = Math.min(...discs.map((d) => d.y - d.r))
        const bottom = Math.max(...discs.map((d) => d.y + d.r))
        // room for the names of the discs at the edges, which reach out beyond them
        const margin = 48
        view.k = Math.min(4, (width - 2 * margin) / Math.max(1, right - left), (height - 2 * margin) / Math.max(1, bottom - top))
        view.x = -((left + right) / 2) * view.k
        view.y = -((top + bottom) / 2) * view.k
      }

      /** Glides to a circle of the graph (world units), so that it fills most of the view, at most at zoom `most`. */
      const glide = (target: { x: number; y: number; r: number }, most: number): void => {
        const { width, height } = canvas.getBoundingClientRect()
        fitting = false
        cancelAnimationFrame(animation)
        const from = { x: -view.x / view.k, y: -view.y / view.k, k: view.k }
        const k = Math.min((0.8 * Math.min(width, height)) / (2 * target.r), most)
        const start = performance.now()
        const step = (now: number): void => {
          const t = Math.min(1, (now - start) / 400)
          const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
          view.k = Math.exp(Math.log(from.k) + (Math.log(k) - Math.log(from.k)) * e)
          view.x = -(from.x + (target.x - from.x) * e) * view.k
          view.y = -(from.y + (target.y - from.y) * e) * view.k
          render()
          if (t < 1) animation = requestAnimationFrame(step)
        }
        animation = requestAnimationFrame(step)
      }

      /** Glides to a topic, so that it fills most of the view (and so is open). */
      zoomTo.current = (topic: number): void => {
        const disc = layout.discs.get(topic)
        // not so close that the cards grow large (unless that is what it takes to open the disc)
        if (disc) glide(disc, Math.max(2, 45 / disc.r))
      }
      /** Glides to a group, so that its topics show. */
      const zoomToGroup = (area: Area): void => glide(area, 4)

      const resize = (): void => {
        const { width, height } = canvas.getBoundingClientRect()
        canvas.width = Math.round(width * devicePixelRatio)
        canvas.height = Math.round(height * devicePixelRatio)
        redraw()
      }

      /** The links' paths: through their topics' and groups' middles when bundled, else straight. */
      const path = (from: Point, to: Point, middles: Point[], strength: number): void => {
        context.moveTo(from.x, from.y)
        if (!bundledRef.current || !middles.length) context.lineTo(to.x, to.y)
        else for (const { control, to: end } of bundledPath(from, to, middles, strength)) context.quadraticCurveTo(control.x, control.y, end.x, end.y)
      }
      const middlesOf = (a: Disc, b: Disc): Point[] =>
        linkMiddles(
          [
            { topic: a.key, group: a.group },
            { topic: b.key, group: b.group }
          ],
          (key) => layout.discs.get(key),
          (group) => layout.groupMiddles.get(group)
        )

      // Drawing thousands of shapes on every move of the pointer made panning lag (in WebKit most). So the scene is
      // drawn at most once a frame, and panning only moves what was drawn, until it leaves the margin; zooming, a
      // chosen topic and the like draw it anew.
      let scheduled = 0
      /** The view the scene was drawn for (null: to be drawn anew). */
      let drawn: { x: number; y: number; k: number } | null = null

      /** Shows the view at the next frame (moving the drawn scene if only panned). */
      function render(): void {
        if (!scheduled) scheduled = requestAnimationFrame(frame)
      }
      /** Draws the scene anew at the next frame: something other than the pan changed. */
      function redraw(): void {
        drawn = null
        render()
      }

      function frame(): void {
        scheduled = 0
        if (fitting) fit()
        const { width, height } = canvas.getBoundingClientRect()
        const ratio = devicePixelRatio
        const marginX = Math.round(width * LAYER_MARGIN)
        const marginY = Math.round(height * LAYER_MARGIN)
        if (!drawn || drawn.k !== view.k || Math.abs(view.x - drawn.x) > marginX || Math.abs(view.y - drawn.y) > marginY) {
          const [w, h] = [width + 2 * marginX, height + 2 * marginY]
          if (layer.width !== Math.round(w * ratio) || layer.height !== Math.round(h * ratio)) {
            layer.width = Math.round(w * ratio)
            layer.height = Math.round(h * ratio)
          }
          drawScene(w, h, Math.min(width, height))
          drawn = { x: view.x, y: view.y, k: view.k }
        }
        screenContext.setTransform(1, 0, 0, 1, 0, 0)
        screenContext.clearRect(0, 0, canvas.width, canvas.height)
        const sx = Math.round((marginX - (view.x - drawn.x)) * ratio)
        const sy = Math.round((marginY - (view.y - drawn.y)) * ratio)
        screenContext.drawImage(layer, sx, sy, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
      }

      /** The scene, on the layer `width` × `height` (CSS pixels) around the view; `viewSize`: the view's shorter side. */
      function drawScene(width: number, height: number, viewSize: number): void {
        const ratio = devicePixelRatio
        const k = view.k
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        context.clearRect(0, 0, width, height)
        context.translate(width / 2 + view.x, height / 2 + view.y)
        context.scale(k, k)
        // what is in view, in world units
        const seen: Box = {
          left: (-width / 2 - view.x) / k,
          right: (width / 2 - view.x) / k,
          top: (-height / 2 - view.y) / k,
          bottom: (height / 2 - view.y) / k
        }
        const inView = (d: Disc): boolean => meets(seen, { left: d.x - d.r, right: d.x + d.r, top: d.y - d.r, bottom: d.y + d.r })
        const open = new Map(discs.map((d) => [d.key, openness(d.r, k)]))
        // the groups of topics: far out an area with a name each, opening into their topics as they grow on screen
        const groupOpen = new Map([...layout.groups.values()].map((g) => [g.id, groupOpenness(g.r, k, viewSize, graph.topics.length)]))
        /** How far a disc's group is open: 1 for a topic in no group. */
        const level = (d: Disc): number => (d.group === null ? 1 : groupOpen.get(d.group)!)
        const focus = selectedRef.current
        const focusGroup = focus === null ? null : (layout.discs.get(focus)?.group ?? null)
        const shown = (key: number): number => (focus === null || key === focus ? 1 : 0.15)
        // like the roads of a map: the strongest strands in view, as many at any zoom
        let strands = 0

        // the groups' areas: each its discs and some room around them, filled as one shape
        for (const area of layout.groups.values()) {
          if (!meets(seen, { left: area.x - area.r, right: area.x + area.r, top: area.y - area.r, bottom: area.y + area.r })) continue
          const dim = focusGroup !== null && area.id !== focusGroup
          context.fillStyle = groupColor(area.id, (dim ? 0.04 : 0.12) * (1 - 0.5 * groupOpen.get(area.id)!))
          context.beginPath()
          for (const key of area.topics) {
            const d = layout.discs.get(key)!
            context.moveTo(d.x + d.r + AREA_PAD, d.y)
            context.arc(d.x, d.y, d.r + AREA_PAD, 0, 2 * Math.PI)
          }
          context.fill()
        }

        // between groups, while they are closed: one strand each, the strongest in view
        let groupStrands = 0
        for (const pair of layout.groupPairs) {
          const [a, b] = [layout.groups.get(pair.a)!, layout.groups.get(pair.b)!]
          const closed = 1 - Math.min(groupOpen.get(a.id)!, groupOpen.get(b.id)!)
          if (closed <= 0) continue
          const box = { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }
          if (!meets(seen, box)) continue
          const chosen = focusGroup !== null && (a.id === focusGroup || b.id === focusGroup)
          const fade = chosen ? 1 : Math.min(1, Math.max(0, (STRANDS - groupStrands) / (0.3 * STRANDS)))
          if (!chosen) groupStrands++
          if (fade <= 0) continue
          const dim = focusGroup !== null && !chosen
          context.strokeStyle = `rgba(110, 110, 110, ${(closed * fade * (dim ? 0.05 : 0.15 + 0.25 * Math.min(1, pair.links / 10))).toFixed(3)})`
          context.lineWidth = strandWidth(pair.links) / k
          context.beginPath()
          context.moveTo(a.x, a.y)
          context.lineTo(b.x, b.y)
          context.stroke()
        }

        // the discs: solid while closed, a faint ground under the cards once open
        for (const disc of discs) {
          if (!inView(disc)) continue
          const o = open.get(disc.key)!
          context.fillStyle = topicColor(disc.key, shown(disc.key) * (0.8 * (1 - o) + 0.08 * o))
          context.beginPath()
          context.arc(disc.x, disc.y, Math.max(disc.r, 2 / k), 0, 2 * Math.PI)
          context.fill()
        }

        // between topics, over the discs: one strand while both are discs, the single links once one of them opens
        context.lineCap = 'round'
        for (const pair of byStrength) {
          if (!meets(seen, pair.box)) continue
          const [a, b] = [layout.discs.get(pair.a)!, layout.discs.get(pair.b)!]
          // within a closed group, or between groups while they are closed, the links stay in the groups' strands
          const shownHere = a.group !== null && a.group === b.group ? level(a) : Math.min(level(a), level(b))
          if (shownHere <= 0) continue
          // single links only between two open topics both in view: a link to a topic out of view stays in its strand
          const opened = inView(a) && inView(b) ? Math.min(open.get(a.key)!, open.get(b.key)!) : 0
          const dim = focus !== null && a.key !== focus && b.key !== focus
          const middles = middlesOf(a, b)
          const chosen = focus !== null && (a.key === focus || b.key === focus)
          // fading out toward the last strands drawn
          const fade = chosen ? 1 : Math.min(1, Math.max(0, (STRANDS - strands) / (0.3 * STRANDS)))
          if (opened < 1 && !chosen) strands++
          if (opened < 1 && fade > 0) {
            // a strand of one link is faint, one of many clear
            const strength = shownHere * fade * (dim ? 0.05 : 0.15 + 0.25 * Math.min(1, pair.edges.length / 5))
            context.strokeStyle = `rgba(110, 110, 110, ${(strength * (1 - opened)).toFixed(3)})`
            context.lineWidth = strandWidth(pair.edges.length) / k
            context.beginPath()
            // through the groups' middles only: the strand starts and ends in the discs' middles
            path(a, b, middles.slice(1, -1), BUNDLE_STRENGTH.between)
            context.stroke()
          }
          if (opened > 0 && fade > 0) {
            context.lineWidth = 1 / k
            for (const e of pair.edges) {
              const [s, t] = [e.source, e.target]
              const [ds, dt] = layout.keyOf.get(s) === a.key ? [a, b] : [b, a]
              context.strokeStyle = `rgba(128, 128, 128, ${((dim ? 0.04 : 0.08 + 0.3 * e.similarity) * opened * fade).toFixed(3)})`
              context.beginPath()
              path(cardPoint(s, open.get(ds.key)!), cardPoint(t, open.get(dt.key)!), middlesOf(ds, dt), BUNDLE_STRENGTH.between)
              context.stroke()
            }
          }
        }

        for (const disc of discs) {
          if (!inView(disc)) continue
          const o = open.get(disc.key)!
          if (o <= 0) continue
          // within the topic: its links and its cards
          context.lineWidth = 1 / k
          for (const e of layout.inner.get(disc.key) ?? []) {
            const dim = focus !== null && disc.key !== focus
            context.strokeStyle = `rgba(128, 128, 128, ${((dim ? 0.04 : 0.12 + 0.4 * e.similarity) * o).toFixed(3)})`
            context.beginPath()
            path(cardPoint(e.source, o), cardPoint(e.target, o), [disc], BUNDLE_STRENGTH.within)
            context.stroke()
          }
          context.fillStyle = topicColor(disc.key, shown(disc.key) * o)
          for (const id of disc.cards) {
            const p = cardPoint(id, o)
            context.beginPath()
            context.arc(p.x, p.y, CARD_RADIUS, 0, 2 * Math.PI)
            context.fill()
          }
        }
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        drawNames(width, height, focus, open, groupOpen)
      }

      /**
       * The names, in screen pixels: of closed groups over their middles, then of topics, over a closed disc, above an
       * open one. Larger ones come first, and a name that would overlap one already drawn is left out, so more names
       * appear as you zoom in. A chosen topic always shows.
       */
      function drawNames(
        width: number,
        height: number,
        focus: number | null,
        open: ReadonlyMap<number, number>,
        groupOpen: ReadonlyMap<number, number>
      ): void {
        const style = getComputedStyle(canvas)
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        context.lineJoin = 'round'
        context.lineWidth = 3
        const halo = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || 'white'
        const placed: Box[] = []
        /** Draws a name at (x, y) unless it would overlap one already drawn or lie out of view. */
        const name = (text: string, x: number, y: number, alpha: number): void => {
          const half = context.measureText(text).width / 2 + 4
          const box = { left: x - half, top: y - 10, right: x + half, bottom: y + 10 }
          if (alpha <= 0.05 || box.right < 0 || box.left > width || box.bottom < 0 || box.top > height) return
          if (placed.some((p) => meets(box, p))) return
          placed.push(box)
          context.globalAlpha = alpha
          context.strokeStyle = halo
          context.strokeText(text, x, y)
          context.fillStyle = style.color
          context.fillText(text, x, y)
        }
        const screen = (p: Point): Point => ({ x: p.x * view.k + width / 2 + view.x, y: p.y * view.k + height / 2 + view.y })

        context.font = `700 14px ${style.fontFamily}`
        for (const area of groupsBySize) {
          const at = screen(area)
          name(groupName(area.id), at.x, at.y, 1 - groupOpen.get(area.id)!)
        }
        context.font = `600 12px ${style.fontFamily}`
        const order = focus === null ? bySize : [...bySize.filter((d) => d.key === focus), ...bySize.filter((d) => d.key !== focus)]
        for (const disc of order) {
          if (disc.cards.length < MIN_NAMED_TOPIC && disc.key !== focus) continue
          const o = open.get(disc.key)!
          const at = screen({ x: disc.x, y: disc.y - disc.r * o })
          // inside a closed group only the group is named
          const inGroup = disc.group === null || disc.key === focus ? 1 : groupOpen.get(disc.group)!
          name(topicName(disc.key), at.x, at.y - 10 * o, inGroup * (focus === null || disc.key === focus ? 1 : 0.35))
        }
        context.globalAlpha = 1
      }
      draw.current = redraw

      /** What is under a point of the canvas (CSS pixels): a card of an open disc, a closed disc, or a closed group. */
      const hit = (px: number, py: number): { card: number } | { disc: Disc } | { area: Area } | null => {
        const { width, height } = canvas.getBoundingClientRect()
        const x = (px - width / 2 - view.x) / view.k
        const y = (py - height / 2 - view.y) / view.k
        const disc = discs.find((d) => Math.hypot(d.x - x, d.y - y) <= Math.max(d.r, 4 / view.k))
        if (!disc) {
          // the room around a closed group's discs
          const area = [...layout.groups.values()].find(
            (g) =>
              groupOpenness(g.r, view.k, Math.min(width, height), graph.topics.length) < 0.5 &&
              g.topics.some((key) => {
                const d = layout.discs.get(key)!
                return Math.hypot(d.x - x, d.y - y) <= d.r + AREA_PAD
              })
          )
          return area ? { area } : null
        }
        const o = openness(disc.r, view.k)
        if (o < 0.5) return { disc }
        let best: { card: number; distance: number } | null = null
        for (const id of disc.cards) {
          const p = cardPoint(id, o)
          const distance = Math.hypot(p.x - x, p.y - y)
          if (distance <= CARD_RADIUS + 3 / view.k && (!best || distance < best.distance)) best = { card: id, distance }
        }
        return best && { card: best.card }
      }

      let drag: { x: number; y: number; moved: boolean } | null = null
      const onDown = (e: PointerEvent): void => {
        cancelAnimationFrame(animation)
        drag = { x: e.clientX, y: e.clientY, moved: false }
        canvas.setPointerCapture(e.pointerId)
      }
      const onMove = (e: PointerEvent): void => {
        const rect = canvas.getBoundingClientRect()
        if (drag) {
          const dx = e.clientX - drag.x
          const dy = e.clientY - drag.y
          if (Math.abs(dx) + Math.abs(dy) > 2) {
            drag.moved = true
            fitting = false
          }
          view.x += dx
          view.y += dy
          drag.x = e.clientX
          drag.y = e.clientY
          render()
        }
        const [x, y] = [e.clientX - rect.left, e.clientY - rect.top]
        const under = hit(x, y)
        const text =
          under === null
            ? null
            : 'card' in under
              ? cardsById.get(under.card)?.label || 'Card'
              : 'area' in under
                ? `${groupsById.get(under.area.id)?.words.join(', ') ?? ''} · ${under.area.topics.length} topics · ${groupsById.get(under.area.id)?.size ?? 0} cards`
                : `${under.disc.key === LOOSE ? 'Cards like no other card' : (topicsById.get(under.disc.key)?.words.join(', ') ?? '')} · ${under.disc.cards.length} cards`
        setHover(text === null ? null : { text, x, y })
      }
      const onUp = (e: PointerEvent): void => {
        const rect = canvas.getBoundingClientRect()
        if (drag && !drag.moved) {
          const under = hit(e.clientX - rect.left, e.clientY - rect.top)
          if (under && 'card' in under) openCard.current(under.card)
          else if (under && 'area' in under) zoomToGroup(under.area)
          else if (under) zoomTo.current(under.disc.key)
        }
        drag = null
      }
      const onWheel = (e: WheelEvent): void => {
        e.preventDefault()
        cancelAnimationFrame(animation)
        const rect = canvas.getBoundingClientRect()
        // zoom around the pointer
        const px = e.clientX - rect.left - rect.width / 2
        const py = e.clientY - rect.top - rect.height / 2
        fitting = false
        const k = Math.min(8, Math.max(0.02, view.k * Math.exp(-e.deltaY * 0.002)))
        view.x = px - ((px - view.x) * k) / view.k
        view.y = py - ((py - view.y) * k) / view.k
        view.k = k
        render()
      }
      const onLeave = (): void => setHover(null)

      canvas.addEventListener('pointerdown', onDown)
      canvas.addEventListener('pointermove', onMove)
      canvas.addEventListener('pointerup', onUp)
      canvas.addEventListener('pointerleave', onLeave)
      canvas.addEventListener('wheel', onWheel, { passive: false })
      const observer = new ResizeObserver(resize)
      observer.observe(canvas)
      resize()
      return () => {
        cancelAnimationFrame(animation)
        cancelAnimationFrame(scheduled)
        // the drawn scene's memory at once, not at the next garbage collection
        layer.width = layer.height = 0
        observer.disconnect()
        canvas.removeEventListener('pointerdown', onDown)
        canvas.removeEventListener('pointermove', onMove)
        canvas.removeEventListener('pointerup', onUp)
        canvas.removeEventListener('pointerleave', onLeave)
        canvas.removeEventListener('wheel', onWheel)
        draw.current = () => {}
        zoomTo.current = () => {}
      }
    }

    work()
    return () => {
      cancelAnimationFrame(frame)
      stop()
    }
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
