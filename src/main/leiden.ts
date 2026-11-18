// Communities in a weighted graph by the Leiden algorithm (Traag, Waltman & van Eck 2019), for a quality with a
// resolution: higher resolution, smaller communities. Two qualities: modularity, whose communities grow with the
// graph, and the Constant Potts Model (CPM), whose resolution is a density: a community's links must outweigh
// `resolution` per pair of its nodes, so communities come out alike in size for a small graph and a large one. It
// improves on Louvain by refining each community before collapsing it, so that every community it returns is
// connected. Unlike the paper, it never draws at random:
// nodes are visited in their order and ties go to the lower id, so the same graph always gives the same communities.
// No Electrobun import: the tests use it in Node.

/** A weighted undirected graph: neighbours per node (both directions), weights within a node (self), degrees. */
interface Net {
  n: number
  to: number[][]
  weight: number[][]
  /** weight of the links within a node (from the collapsed communities), counted once */
  self: Float64Array
  /** the sum of a node's link weights, its self links counted twice */
  degree: Float64Array
  /** twice the sum of all weights */
  total: number
  /** how many original nodes each node stands for (CPM weighs communities by it) */
  size: Float64Array
}

/** What makes a split into communities good: modularity or CPM, with a resolution. */
export interface Quality {
  kind: 'modularity' | 'cpm'
  resolution: number
}

/**
 * The penalty for a community, as `scale` times the product of the masses of what it joins: degrees for modularity
 * (against the links expected by chance), sizes for CPM (against `resolution` per pair of nodes).
 */
function penalty(net: Net, quality: Quality): { mass: Float64Array; scale: number } {
  return quality.kind === 'cpm' ? { mass: net.size, scale: quality.resolution } : { mass: net.degree, scale: quality.resolution / net.total }
}

const EPSILON = 1e-12

function netFrom(n: number, edges: readonly (readonly [number, number, number])[], size: Float64Array = new Float64Array(n).fill(1)): Net {
  const to: number[][] = Array.from({ length: n }, () => [])
  const weight: number[][] = Array.from({ length: n }, () => [])
  const self = new Float64Array(n)
  const degree = new Float64Array(n)
  let total = 0
  for (const [a, b, w] of edges) {
    if (a === b) {
      self[a] += w
      degree[a] += 2 * w
    } else {
      to[a].push(b)
      weight[a].push(w)
      to[b].push(a)
      weight[b].push(w)
      degree[a] += w
      degree[b] += w
    }
    total += 2 * w
  }
  // neighbours in node order, whatever order the links came in: the queue and the ties follow it
  for (let v = 0; v < n; v++) {
    const order = to[v].map((_, i) => i).sort((i, j) => to[v][i] - to[v][j])
    to[v] = order.map((i) => to[v][i])
    weight[v] = order.map((i) => weight[v][i])
  }
  return { n, to, weight, self, degree, total, size }
}

/**
 * Moves single nodes to the neighbouring community that raises the quality most, until none does: a queue of nodes
 * whose neighbourhood changed, starting with all. `community` is changed in place; ids stay below `net.n`.
 */
function moveNodes(net: Net, community: Int32Array, quality: Quality): void {
  const { n, to, weight } = net
  const { mass, scale } = penalty(net, quality)
  const communityMass = new Float64Array(n)
  const members = new Int32Array(n)
  for (let v = 0; v < n; v++) {
    communityMass[community[v]] += mass[v]
    members[community[v]]++
  }
  const empty: number[] = []
  for (let c = n - 1; c >= 0; c--) if (members[c] === 0) empty.push(c)
  const queue = new Int32Array(n)
  const queued = new Uint8Array(n).fill(1)
  for (let v = 0; v < n; v++) queue[v] = v
  let head = 0
  let size = n
  const toCommunity = new Float64Array(n)
  const touched: number[] = []
  while (size > 0) {
    const v = queue[head]
    head = (head + 1) % n
    size--
    queued[v] = 0
    const own = community[v]
    const k = mass[v]
    for (let i = 0; i < to[v].length; i++) {
      const c = community[to[v][i]]
      if (toCommunity[c] === 0) touched.push(c)
      toCommunity[c] += weight[v][i]
    }
    communityMass[own] -= k
    members[own]--
    const gain = (c: number): number => toCommunity[c] - scale * k * communityMass[c]
    let best = own
    let bestGain = gain(own)
    for (const c of touched) {
      const g = gain(c)
      // equal gains: stay, or else the lower id
      if (g > bestGain + EPSILON || (Math.abs(g - bestGain) <= EPSILON && best !== own && c < best)) {
        best = c
        bestGain = g
      }
    }
    // alone, a node gains nothing: better than a community it does not fit
    if (bestGain < -EPSILON && members[own] > 0) best = empty.pop()!
    if (members[own] === 0 && best !== own) empty.push(own)
    communityMass[best] += k
    members[best]++
    community[v] = best
    for (const c of touched) toCommunity[c] = 0
    touched.length = 0
    if (best === own) continue
    for (const u of to[v]) {
      if (community[u] !== best && !queued[u]) {
        queue[(head + size) % n] = u
        queued[u] = 1
        size++
      }
    }
  }
}

/**
 * Splits each community into well-connected parts (Leiden's refinement): every node starts alone, and a node still
 * alone joins the part within its community that raises the quality most, if that part is connected well enough to
 * the rest of the community. Returns each node's part.
 */
function refine(net: Net, community: Int32Array, quality: Quality): Int32Array {
  const { n, to, weight } = net
  const { mass, scale } = penalty(net, quality)
  const part = Int32Array.from({ length: n }, (_, v) => v)
  const partMass = Float64Array.from(mass)
  const partSize = new Int32Array(n).fill(1)
  // the weight from each node, and later each part, to the rest of its community
  const outside = new Float64Array(n)
  const communityMass = new Float64Array(n)
  const byCommunity = new Map<number, number[]>()
  for (let v = 0; v < n; v++) {
    communityMass[community[v]] += mass[v]
    const list = byCommunity.get(community[v]) ?? []
    list.push(v)
    byCommunity.set(community[v], list)
    for (let i = 0; i < to[v].length; i++) if (community[to[v][i]] === community[v]) outside[v] += weight[v][i]
  }
  const toPart = new Float64Array(n)
  const touched: number[] = []
  for (const nodes of byCommunity.values()) {
    if (nodes.length < 2) continue
    const K = communityMass[community[nodes[0]]]
    const connected = (p: number): boolean => outside[p] >= scale * partMass[p] * (K - partMass[p]) - EPSILON
    for (const v of nodes) {
      if (partSize[part[v]] !== 1 || !connected(v)) continue
      const k = mass[v]
      for (let i = 0; i < to[v].length; i++) {
        const u = to[v][i]
        if (community[u] !== community[v]) continue
        const p = part[u]
        if (toPart[p] === 0) touched.push(p)
        toPart[p] += weight[v][i]
      }
      let best = v
      let bestGain = 0
      for (const p of touched) {
        if (p === v || !connected(p)) continue
        const g = toPart[p] - scale * k * partMass[p]
        if (g > bestGain + EPSILON || (Math.abs(g - bestGain) <= EPSILON && best !== v && p < best)) {
          best = p
          bestGain = g
        }
      }
      if (best !== v) {
        // the links between v and its new part are inside it now
        outside[best] += outside[v] - 2 * toPart[best]
        partMass[best] += k
        partMass[v] = 0
        partSize[best]++
        partSize[v] = 0
        part[v] = best
      }
      for (const p of touched) toPart[p] = 0
      touched.length = 0
    }
  }
  return part
}

/** Numbers the values 0, 1, … in the order they first appear. */
function renumber(values: Int32Array): { ids: Int32Array; count: number } {
  const map = new Map<number, number>()
  const ids = values.map((v) => {
    let id = map.get(v)
    if (id === undefined) map.set(v, (id = map.size))
    return id
  })
  return { ids, count: map.size }
}

/** The graph of the parts: each part one node, the links between parts summed, those within a part its self weight. */
function collapse(net: Net, part: Int32Array, count: number): Net {
  const edges = new Map<number, number>()
  const self = new Float64Array(count)
  for (let v = 0; v < net.n; v++) {
    self[part[v]] += net.self[v]
    for (let i = 0; i < net.to[v].length; i++) {
      const u = net.to[v][i]
      if (u < v) continue
      const [a, b] = [part[v], part[u]]
      if (a === b) self[a] += net.weight[v][i]
      else {
        const key = a < b ? a * count + b : b * count + a
        edges.set(key, (edges.get(key) ?? 0) + net.weight[v][i])
      }
    }
  }
  const list: [number, number, number][] = [...edges].map(([key, w]) => [Math.floor(key / count), key % count, w])
  for (let p = 0; p < count; p++) if (self[p]) list.push([p, p, self[p]])
  const size = new Float64Array(count)
  for (let v = 0; v < net.n; v++) size[part[v]] += net.size[v]
  return netFrom(count, list, size)
}

/**
 * Each node's community (numbered 0, 1, … in node order) in the graph of `n` nodes with these weighted links, for
 * this quality (plain modularity by default). `sizes`: how many things each node stands for, for CPM (1 each).
 */
export function leiden(
  n: number,
  edges: readonly (readonly [number, number, number])[],
  quality: Quality = { kind: 'modularity', resolution: 1 },
  sizes?: Float64Array
): Int32Array {
  let net = netFrom(n, edges, sizes)
  // each original node's node in the current, collapsed graph
  let nodeOf = Int32Array.from({ length: n }, (_, v) => v)
  let community: Int32Array = Int32Array.from({ length: n }, (_, v) => v)
  for (let round = 0; round < 50; round++) {
    moveNodes(net, community, quality)
    const { ids, count } = renumber(community)
    // every community a single node: nothing left to collapse
    if (count === net.n) {
      community = ids
      break
    }
    let parts = renumber(refine(net, ids, quality))
    // the refinement split nothing apart from single nodes: collapse the communities themselves (as Louvain does)
    if (parts.count === net.n) parts = { ids, count }
    const collapsed = collapse(net, parts.ids, parts.count)
    // the collapsed graph starts from the communities found so far
    const next = new Int32Array(parts.count)
    for (let v = 0; v < net.n; v++) next[parts.ids[v]] = ids[v]
    nodeOf = nodeOf.map((v) => parts.ids[v])
    net = collapsed
    community = renumber(next).ids
  }
  return renumber(nodeOf.map((v) => community[v])).ids
}

/** The modularity (with this resolution) of a split of the graph into communities: higher is better. */
export function modularity(n: number, edges: readonly (readonly [number, number, number])[], community: ArrayLike<number>, resolution = 1): number {
  const net = netFrom(n, edges)
  const inside = new Map<number, number>()
  const degrees = new Map<number, number>()
  for (const [a, b, w] of edges) if (community[a] === community[b]) inside.set(community[a], (inside.get(community[a]) ?? 0) + w)
  for (let v = 0; v < n; v++) degrees.set(community[v], (degrees.get(community[v]) ?? 0) + net.degree[v])
  let q = 0
  for (const [c, d] of degrees) q += (2 * (inside.get(c) ?? 0)) / net.total - resolution * (d / net.total) ** 2
  return q
}

/**
 * The graph of the communities: one node per community, the links between two summed, those within one as its self
 * link. Running `leiden` on it at a lower resolution groups the communities, the next level up.
 */
export function communityGraph(
  edges: readonly (readonly [number, number, number])[],
  community: ArrayLike<number>
): [number, number, number][] {
  const sums = new Map<string, [number, number, number]>()
  for (const [a, b, w] of edges) {
    const [x, y] = [community[a], community[b]]
    const [p, q] = x <= y ? [x, y] : [y, x]
    const edge = sums.get(`${p}:${q}`) ?? [p, q, 0]
    edge[2] += w
    sums.set(`${p}:${q}`, edge)
  }
  return [...sums.values()].sort((e, f) => e[0] - f[0] || e[1] - f[1])
}
