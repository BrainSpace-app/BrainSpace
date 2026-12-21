import { describe, expect, it } from 'vitest'
import { markdownText, type GraphNote } from '../graphNotes'
import { TOPIC_RESOLUTION, buildCardGraph, buildCardGraphAsync, fieldText, stem, topicResolution, words, documentKey, type GraphCard } from '../cardGraph'

let nextId = 1
const card = (front: string, back: string, tags = '', deckId = 1): GraphCard => ({ id: nextId++, deckId, front, back, tags })

describe('fieldText', () => {
  it('drops markup, images, entities and formula commands', () => {
    expect(fieldText('<b>Fourier</b>&nbsp;series<img src="wave.png"> \\frac{a}{b}').replace(/\s+/g, ' ').trim()).toBe(
      'Fourier series {a}{b}'
    )
  })

  it('drops markup that a card holds as text', () => {
    expect(fieldText('&lt;span style="color: rgb(0, 0, 0)"&gt;Stack&lt;/span&gt;').trim()).toBe('Stack')
  })
})

describe('words', () => {
  it('keeps meaningful words in lower case, also with umlauts', () => {
    expect(words('Die Größe der Matrix ist 42 and the RANK is 3')).toEqual(['größe', 'matrix', 'rank'])
  })

  it('leaves out words of a course\'s structure and ids, but keeps words with digits that mean something', () => {
    expect(words('Vorlesung3 chapter Blatt07 lecture übung image eea92c879a804502a9bf x86 ipv4 cuda')).toEqual(['image', 'x86', 'ipv4', 'cuda'])
    expect(words('the 1st and 4ter step, 100m and 70cm, a 16x16 block, 2pl and i2c')).toEqual(['step', 'block', '2pl', 'i2c'])
  })
})

describe('stem', () => {
  it('gives the forms of a word one stem, in German and English', () => {
    const same = [
      ['roboter', 'robotern', 'roboters'],
      ['deadlock', 'deadlocks'],
      ['element', 'elemente', 'elementen', 'elements'],
      ['referenztyp', 'referenztypen'],
      ['implementieren', 'implementiert', 'implementierte'],
      ['interface', 'interfaces'],
      ['thread', 'threads'],
      ['schedule', 'scheduled', 'scheduling'],
      ['filter', 'filtern', 'filters', 'filtering'],
      ['dynamische', 'dynamischen'],
      ['eingabe', 'eingaben'],
      ['gpu', 'gpus'],
      ['merge', 'merged'],
      ['regel', 'regeln'],
      ['scan', 'scannen'],
      ['coherent', 'coherently'],
      ['modell', 'modelle', 'model', 'models']
    ]
    for (const forms of same) expect(new Set(forms.map(stem)).size, forms.join(', ')).toBe(1)
  })

  it('leaves short words, and an s that belongs to the word', () => {
    expect(['layer', 'class', 'status', 'analysis', 'string', 'speed', 'implementierung'].map(stem)).toEqual([
      'layer',
      'class',
      'status',
      'analysis',
      'string',
      'speed',
      'implementierung'
    ])
  })
})

describe('buildCardGraph', () => {
  const cards = [
    card('What does a CUDA kernel run on?', 'On the GPU, in many CUDA threads'),
    card('How are CUDA threads grouped?', 'CUDA threads form blocks on the GPU'),
    card('What is GPU shared memory in CUDA?', 'Memory shared by the threads of a block'),
    card('Was ist eine Eigenwertzerlegung?', 'Zerlegung einer Matrix in Eigenwerte und Eigenvektoren'),
    card('Wann ist eine Matrix diagonalisierbar?', 'Wenn es eine Basis aus Eigenvektoren der Matrix gibt'),
    card('Was sind Eigenwerte einer Matrix?', 'Skalare mit Matrix mal Eigenvektor gleich Eigenwert mal Eigenvektor'),
    card('Capital of France?', 'Paris')
  ]
  // filler cards, so that the topic words are rare (as in a real collection)
  const filler = Array.from({ length: 40 }, (_, i) => card(`Filler question ${i} alpha${i}`, `beta${i} gamma${i}`))
  const graph = buildCardGraph([...cards, ...filler])
  const topicOf = (c: GraphCard): number | null => graph.nodes.find((n) => n.key === documentKey(c))!.topic

  it('links cards that share rare words, and puts them in one topic', () => {
    const [gpu1, gpu2, gpu3, la1, la2, la3] = cards
    expect(topicOf(gpu1)).not.toBeNull()
    expect(topicOf(gpu2)).toBe(topicOf(gpu1))
    expect(topicOf(gpu3)).toBe(topicOf(gpu1))
    expect(topicOf(la1)).not.toBeNull()
    expect(topicOf(la2)).toBe(topicOf(la1))
    expect(topicOf(la3)).toBe(topicOf(la1))
    expect(topicOf(la1)).not.toBe(topicOf(gpu1))
  })

  it('leaves a card that is like no other without links and topic', () => {
    const lonely = cards[6]
    expect(topicOf(lonely)).toBeNull()
    expect(graph.edges.some((e) => e.source === documentKey(lonely) || e.target === documentKey(lonely))).toBe(false)
  })

  it('names topics by their words', () => {
    const gpu = graph.topics.find((t) => t.id === topicOf(cards[0]))!
    expect(gpu.size).toBe(3)
    expect(gpu.words).toContain('cuda')
    const la = graph.topics.find((t) => t.id === topicOf(cards[3]))!
    expect(la.words.some((w) => w.startsWith('eigen') || w === 'matrix')).toBe(true)
  })

  it('gives each edge once, between known cards, with a similarity from the minimum to 1', () => {
    const ids = new Set(graph.nodes.map((n) => n.key))
    const keys = graph.edges.map((e) => `${e.source}:${e.target}`)
    expect(new Set(keys).size).toBe(keys.length)
    for (const e of graph.edges) {
      expect(ids.has(e.source) && ids.has(e.target)).toBe(true)
      expect(Number(e.source.slice(5))).toBeLessThan(Number(e.target.slice(5)))
      expect(e.similarity).toBeGreaterThanOrEqual(0.2)
      expect(e.similarity).toBeLessThanOrEqual(1)
    }
  })

  it('limits the links each card starts', () => {
    const many = Array.from({ length: 30 }, (_, i) => card(`Kernel thread block ${i}`, 'GPU warp scheduler kernel'))
    const g = buildCardGraph([...many, ...filler], { neighbours: 2 })
    // every card starts at most 2 links, so there are at most 2 per card
    expect(g.edges.length).toBeLessThanOrEqual(2 * many.length)
  })

  it('gives the same graph for the same cards in any order', () => {
    const again = buildCardGraph([...filler, ...cards].reverse())
    expect(again).toEqual(graph)
  })

  it('labels a card with the start of its front as plain text', () => {
    const long = card(`<b>${'word '.repeat(40)}</b>`, '')
    const node = buildCardGraph([long]).nodes[0]
    expect(node.label.length).toBeLessThanOrEqual(80)
    expect(node.label.endsWith('…')).toBe(true)
    expect(node.label).not.toContain('<')
  })

  it('handles no cards', () => {
    expect(buildCardGraph([])).toEqual({ nodes: [], edges: [], topics: [], groups: [] })
  })
})

const note = (path: string, text: string, links: string[] = []): GraphNote => ({ path, name: path.split('/').at(-1)!.slice(0, -3), hash: text, text, links })

describe('notes in the card graph', () => {
  it('orders notes after cards and names mixed and note-only topics by shared words', () => {
    const cell = card('Mitochondria', '')
    const docs = [note('Zoo.md', 'tiger'), cell, note('Bio/Cells.md', 'mitochondria'), note('Cat.md', 'tigers'), note('Paris.md', 'France')]
    const graph = buildCardGraph(docs)
    expect(graph).toEqual(buildCardGraph(docs.reverse()))
    expect(graph.nodes.map((n) => n.key)).toEqual([documentKey(cell), 'note:Bio/Cells.md', 'note:Cat.md', 'note:Paris.md', 'note:Zoo.md'])
    expect(graph.nodes.map((n) => n.topic)).toEqual([0, 0, 1, null, 1])
    expect(graph.topics.map((t) => t.words)).toEqual([['mitochondria'], ['tiger']])
    expect(graph.nodes[1]).toMatchObject({ kind: 'note', path: 'Bio/Cells.md', label: 'Cells' })
  })

  it('names a topic with visible Markdown words', () => {
    const text = markdownText('---\ntitle: metadata\n---\n# **Cell**\n- [Membrane](hidden) ![](secret.png)\n```javascript\nProtein\n```')
    const graph = buildCardGraph([note('A.md', text), note('B.md', text)], { topicWords: 10 })
    expect(graph.topics[0].words).toEqual(['cell', 'membrane', 'protein'])
  })

  it('merges explicit and similarity links, skipping missing notes and self links', () => {
    const a = note('A.md', 'cell', ['A.md', 'B.md', 'C.md', 'D.md'])
    const b = note('B.md', 'cell', ['A.md'])
    const c = note('C.md', 'rock')
    const docs = [a, b, c]
    const embeddings = new Map([[documentKey(a), Float32Array.of(1, 0)], [documentKey(b), Float32Array.of(0.8, 0.6)]])
    for (const graph of [buildCardGraph(docs), buildCardGraph(docs, {}, embeddings)]) {
      expect(graph.edges).toEqual([
        { source: 'note:A.md', target: 'note:B.md', similarity: 1 },
        { source: 'note:A.md', target: 'note:C.md', similarity: 1 }
      ])
    }
  })

  it('keeps the most frequent stems of a long note', () => {
    const terms = Array.from({ length: 300 }, (_, i) => `term${i}z term${i}z`).join(' ')
    const graph = buildCardGraph([note('Long.md', 'discard ' + terms), card('discard', ''), card('term299z', '')])
    expect(graph.nodes.map((n) => n.topic)).toEqual([null, 0, 0])
  })

  it('joins notes to cards by embeddings without shared words', () => {
    const docs = [card('French', ''), note('Book.md', 'français')]
    const graph = buildCardGraph(docs, {}, new Map(docs.map((doc) => [documentKey(doc), Float32Array.of(1, 0)])))
    expect(graph.nodes.map((n) => n.topic)).toEqual([0, 0])
  })
})

describe('buildCardGraph with embeddings', () => {
  /** A unit vector pointing mostly along `axis`, a little along the others. */
  const along = (axis: number, wobble = 0): Float32Array => {
    const v = Float32Array.from({ length: 4 }, (_, i) => (i === axis ? 1 : 0.1 + wobble))
    const norm = Math.hypot(...v)
    return v.map((x) => x / norm)
  }
  // no shared words at all: only the embeddings can tell that these cards belong together
  const cards = [
    card('Was ist ein Iterator?', 'Ein Objekt zum Durchlaufen'),
    card('How do you walk through a collection?', 'With hasNext and next'),
    card('Hauptstadt von Frankreich?', 'Paris'),
    card('Capital of Germany?', 'Berlin'),
    card('Something unrelated', 'Entirely')
  ]
  const embeddings = new Map([
    [documentKey(cards[0]), along(0)],
    [documentKey(cards[1]), along(0, 0.05)],
    [documentKey(cards[2]), along(1)],
    [documentKey(cards[3]), along(1, 0.05)]
    // cards[4] has none
  ])
  const graph = buildCardGraph(cards, {}, embeddings)
  const topicOf = (c: GraphCard): number | null => graph.nodes.find((n) => n.key === documentKey(c))!.topic

  it('links cards by their embeddings, even without shared words', () => {
    expect(buildCardGraph(cards).edges).toEqual([])
    expect(graph.edges.map((e) => [e.source, e.target])).toEqual([
      [documentKey(cards[0]), documentKey(cards[1])],
      [documentKey(cards[2]), documentKey(cards[3])]
    ])
    expect(topicOf(cards[0])).toBe(topicOf(cards[1]))
    expect(topicOf(cards[2])).toBe(topicOf(cards[3]))
    expect(topicOf(cards[0])).not.toBe(topicOf(cards[2]))
  })

  it('leaves a card without an embedding unlinked, and still has a node for it', () => {
    expect(topicOf(cards[4])).toBeNull()
    expect(graph.nodes).toHaveLength(cards.length)
  })

  it('asks for more similarity than TF-IDF, as sentence models rate unrelated texts above 0', () => {
    // cosine of along(0) and along(1) is about 0.17: linked with the TF-IDF threshold, not with the embedding one
    expect(buildCardGraph(cards, { minSimilarity: 0.1 }, embeddings).edges.length).toBeGreaterThan(2)
  })

  it('gives the same graph for the same cards and embeddings in any order', () => {
    expect(buildCardGraph([...cards].reverse(), {}, embeddings)).toEqual(graph)
  })

  it('skips an embedding of another length than most, also on the first card', () => {
    const odd = new Map(embeddings).set(documentKey(cards[0]), Float32Array.of(1, 0, 0))
    expect(buildCardGraph(cards, {}, odd).edges.map((e) => [e.source, e.target])).toEqual([[documentKey(cards[2]), documentKey(cards[3])]])
  })
})

describe('topics and groups of topics', () => {
  // four clusters of six cards; clusters 0 and 1 are a little alike, and so are 2 and 3
  const centre = (cluster: number): number[] =>
    Array.from({ length: 8 }, (_, d) => (d === cluster ? 1 : d === 4 + (cluster >> 1) ? 0.6 : 0))
  const cards = Array.from({ length: 24 }, (_, i) => card(`card ${i}`, ''))
  const embeddings = new Map(
    cards.map((c, i) => {
      const v = Float32Array.from(centre(Math.floor(i / 6)), (x, d) => x + (d === 6 + (i % 2) ? 0.05 * (i % 3) : 0))
      const norm = Math.hypot(...v)
      return [documentKey(c), v.map((x) => x / norm)]
    })
  )
  // seven links per card: five within its cluster, two to the cluster it is a little like; such small clusters, so
  // closely linked, need a higher resolution than a real collection to stay apart
  const options = { neighbours: 7, minSimilarity: 0.2, resolution: 0.2 }
  const graph = buildCardGraph(cards, options, embeddings)
  const topicOf = (i: number): number => graph.nodes.find((n) => n.key === documentKey(cards[i]))!.topic!
  const groupOf = (i: number): number | null => graph.topics.find((t) => t.id === topicOf(i))!.group

  it('makes a topic of each cluster', () => {
    expect(graph.topics.map((t) => t.size)).toEqual([6, 6, 6, 6])
    for (let i = 0; i < 24; i++) expect(topicOf(i)).toBe(topicOf(Math.floor(i / 6) * 6))
  })

  it('groups the topics that are alike, the level above', () => {
    expect(graph.groups.map((g) => [g.size, g.topics])).toEqual([
      [12, 2],
      [12, 2]
    ])
    expect(groupOf(0)).toBe(groupOf(6))
    expect(groupOf(12)).toBe(groupOf(18))
    expect(groupOf(0)).not.toBe(groupOf(12))
  })

  it('splits the cards more coarsely at a lower resolution', () => {
    expect(buildCardGraph(cards, { ...options, resolution: 0.02 }, embeddings).topics.map((t) => t.size)).toEqual([12, 12])
  })
})

describe('groups of many topics', () => {
  // 36 clusters of six cards in four families of nine, the clusters of a family a little alike
  const clusters = 36
  const family = (cluster: number): number => Math.floor(cluster / 9)
  const cards = Array.from({ length: 6 * clusters }, (_, i) => card(`card ${i}`, ''))
  const embeddings = new Map(
    cards.map((c, i) => {
      const cluster = Math.floor(i / 6)
      const v = Float32Array.from({ length: clusters + 6 }, (_, d) =>
        d === cluster ? 1 : d === clusters + family(cluster) ? 0.6 : d === clusters + 4 + (i % 2) ? 0.05 * (i % 3) : 0
      )
      const norm = Math.hypot(...v)
      return [documentKey(c), v.map((x) => x / norm)]
    })
  )
  const graph = buildCardGraph(cards, { neighbours: 7, minSimilarity: 0.2, resolution: 0.2 }, embeddings)

  it('makes no more groups and lone topics than about 1.5 × √(topics), each within a family', () => {
    expect(graph.topics).toHaveLength(clusters)
    const lobes = new Set(graph.topics.map((t) => (t.group === null ? `topic ${t.id}` : `group ${t.group}`)))
    expect(lobes.size).toBeLessThanOrEqual(Math.round(1.5 * Math.sqrt(clusters)))
    expect(graph.groups.length).toBeGreaterThanOrEqual(4)
    const familyOf = (topic: number): number => family(Math.floor(cards.findIndex((c) => graph.nodes.find((n) => n.key === documentKey(c))!.topic === topic) / 6))
    for (const g of graph.groups) expect(new Set(graph.topics.filter((t) => t.group === g.id).map((t) => familyOf(t.id))).size).toBe(1)
  })
})

describe('topic names', () => {
  // two topics that share a word, among many unrelated cards
  const along = (axis: number, i: number): Float32Array => {
    const v = Float32Array.from({ length: 4 }, (_, d) => (d === axis ? 1 : d === 3 ? 0.05 * i : 0))
    const norm = Math.hypot(...v)
    return v.map((x) => x / norm)
  }
  const eigen = Array.from({ length: 6 }, (_, i) => card(`Matrix Eigenwert ${i}`, `Eigenvektor der Matrix, Fall ${i}`))
  const det = Array.from({ length: 6 }, (_, i) => card(`Matrix Determinante ${i}`, `Determinante berechnen, Fall ${i}`))
  const others = Array.from({ length: 100 }, (_, i) => card(`Unrelated ${i} word${i}`, `thing${i}`))
  const embeddings = new Map([...eigen.map((c, i) => [documentKey(c), along(0, i)] as const), ...det.map((c, i) => [documentKey(c), along(1, i)] as const)])
  const graph = buildCardGraph([...eigen, ...det, ...others], {}, embeddings)
  const topicOf = (c: GraphCard) => graph.topics.find((t) => t.id === graph.nodes.find((n) => n.key === documentKey(c))!.topic)!

  it('leaves out the words the user ignores, in all their forms', () => {
    const lectures = Array.from({ length: 4 }, (_, i) => card(`Robotik ${i}`, `Sensoren, cer ${i % 2 ? 'Vorlesungen' : 'Vorlesung'}`, 'cer'))
    const embedded = new Map(lectures.map((c, i) => [documentKey(c), along(2, i)]))
    const plain = buildCardGraph([...lectures, ...others], {}, embedded).topics[0].words
    expect(plain).toContain('cer')
    const ignoring = buildCardGraph([...lectures, ...others], { ignoredWords: ['CER', 'sensor'] }, embedded).topics[0].words
    expect(ignoring).not.toContain('cer')
    expect(ignoring).not.toContain('sensoren')
    expect(ignoring).toContain('robotik')
  })

  it('names a topic by a word in the form its cards use most, and counts the forms of a word as one', () => {
    const robots = Array.from({ length: 4 }, (_, i) => card(`Roboter ${i}`, i < 3 ? 'mit Robotern und Sensoren' : 'ein Roboter'))
    const g = buildCardGraph([...robots, ...others], {}, new Map(robots.map((c, i) => [documentKey(c), along(2, i)])))
    const words = g.topics[0].words
    expect(words[0]).toBe('roboter')
    expect(words.filter((w) => stem(w) === stem('roboter'))).toHaveLength(1)
  })

  it('names a topic first by the words that set it apart, not by the words it shares with another', () => {
    // "matrix" and "fall" are in every card of both topics: they come after the topic's own words
    expect(topicOf(eigen[0]).words.slice(0, 2)).toEqual(['eigenvektor', 'eigenwert'])
    expect(topicOf(det[0]).words.slice(0, 2)).toEqual(['berechnen', 'determinante'])
  })
})

describe('buildCardGraphAsync', () => {
  // 2,000 cards with 64 numbers each: two million comparisons, well over one 25 ms stretch, and enough for threads
  let id = 1000
  const cards = Array.from({ length: 2000 }, (_, i) => ({ id: id++, deckId: 1, front: `card ${i}`, back: 'x', tags: '' }))
  const embeddings = new Map(
    cards.map((c, i) => {
      // groups along 16 axes, each card a little different
      const v = Float32Array.from({ length: 64 }, (_, d) => (d === i % 16 ? 1 : 0.02 * ((i * 7 + d * 3) % 5)))
      const norm = Math.hypot(...v)
      return [documentKey(c), v.map((x) => x / norm)]
    })
  )

  it('gives the same graph as buildCardGraph, comparing in worker threads', async () => {
    const graph = await buildCardGraphAsync(cards, {}, embeddings)
    expect(graph).toEqual(buildCardGraph(cards, {}, embeddings))
    expect(graph.topics.length).toBeGreaterThan(0)
  })

  it('gives the same graph without worker threads, pausing while it compares embeddings', async () => {
    let pauses = 0
    const pause = (): Promise<void> => {
      pauses++
      return new Promise((resolve) => setImmediate(resolve))
    }
    const graph = await buildCardGraphAsync(cards, {}, embeddings, pause, false)
    expect(graph).toEqual(buildCardGraph(cards, {}, embeddings))
    expect(pauses).toBeGreaterThan(0)
  })

  it('stops when its signal is aborted, also in threads, without comparing here instead', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(buildCardGraphAsync(cards, {}, embeddings, undefined, true, stop.signal)).rejects.toThrow()
    const later = new AbortController()
    const pause = (): Promise<void> => {
      later.abort()
      return Promise.resolve()
    }
    await expect(buildCardGraphAsync(cards, {}, embeddings, pause, false, later.signal)).rejects.toThrow()
  })

  it('yields to the main process while comparing 7,000 cards and 1,000 notes by words', async () => {
    const many = Array.from({ length: 7000 }, (_, i) => card(`cell${i}z`, ''))
    const notes = Array.from({ length: 1000 }, (_, i) => note(`${i}.md`, `cell${i}z ` + 'membrane nucleus protein '.repeat(20)))
    let pauses = 0
    const graph = await buildCardGraphAsync([...many, ...notes], {}, undefined, () => Promise.resolve(void pauses++))
    expect(pauses).toBeGreaterThan(0)
    expect(graph.nodes).toHaveLength(8000)
    expect(graph.topics).toHaveLength(1000)
  })
})

describe('topicResolution', () => {
  it('takes the three topic sizes, and medium for anything else', () => {
    expect(topicResolution('small')).toBe(TOPIC_RESOLUTION.small)
    expect(topicResolution('large')).toBe(TOPIC_RESOLUTION.large)
    for (const other of ['constructor', 'toString', undefined, 3]) expect(topicResolution(other)).toBe(TOPIC_RESOLUTION.medium)
  })
})
