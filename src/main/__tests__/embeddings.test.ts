import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GraphCard } from '../cardGraph'
import { EmbeddingCache, embedCards, embeddingText, hashOf, passageHash, type Embedder } from '../embeddings'

let dir: string
let cache: EmbeddingCache

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-embeddings-'))
  cache = new EmbeddingCache(join(dir, 'embeddings.db'))
})
afterEach(() => {
  cache.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A fake embedder that counts what it was asked, and gives each text a vector from its length (not normalized). */
function counting(): Embedder & { asked: string[][] } {
  const asked: string[][] = []
  return {
    asked,
    embed: (_method, texts) => {
      asked.push([...texts])
      return Promise.resolve(texts.map((t) => Float32Array.from([t.length, 1, 0])))
    }
  }
}

const card = (id: number, front: string, back = 'back'): GraphCard => ({ id, deckId: 1, front, back, tags: '' })

describe('embeddingText', () => {
  it('is the plain text of front and back', () => {
    expect(embeddingText(card(1, '<b>Iterator</b>&nbsp;in Java', 'hasNext()<br>next()'))).toBe('Iterator in Java\nhasNext() next()')
  })

  it('is empty for a card with only an image', () => {
    expect(embeddingText(card(1, '<img src="a.png">', '<img src="b.png">'))).toBe('')
  })
})

describe('embedCards', () => {
  it('embeds in batches with progress, normalized, and skips cards without text', async () => {
    const cards = [...Array.from({ length: 70 }, (_, i) => card(i + 1, `card ${i}`)), card(99, '<img src="x.png">', '')]
    const embedder = counting()
    const progress: string[] = []
    const result = await embedCards(cards, 'm', embedder, cache, ({ done, total }) => progress.push(`${done}/${total}`))
    expect(embedder.asked.map((batch) => batch.length)).toEqual([64, 6])
    expect(progress).toEqual(['0/70', '64/70', '70/70'])
    expect(result.size).toBe(70)
    expect(result.has(99)).toBe(false)
    const v = result.get(1)!
    expect(Math.hypot(...v)).toBeCloseTo(1, 5)
  })

  it('keeps embeddings, and embeds again only cards that changed', async () => {
    const first = counting()
    await embedCards([card(1, 'one'), card(2, 'two')], 'm', first, cache)
    const again = counting()
    const progress: string[] = []
    const result = await embedCards([card(1, 'one'), card(2, 'two, edited')], 'm', again, cache, ({ done, total }) => progress.push(`${done}/${total}`))
    expect(again.asked).toEqual([['two, edited\nback']])
    expect(progress).toEqual(['1/2', '2/2'])
    expect([...result.keys()].sort()).toEqual([1, 2])
    // the kept vector comes back as it was stored
    expect([...result.get(1)!]).toEqual([...(await embedCards([card(1, 'one')], 'm', counting(), cache)).get(1)!])
  })

  it('keeps embeddings per method, and forgets a method', async () => {
    await embedCards([card(1, 'one')], 'a', counting(), cache)
    const b = counting()
    await embedCards([card(1, 'one')], 'b', b, cache)
    expect(b.asked).toHaveLength(1)
    cache.forget('a')
    const a = counting()
    await embedCards([card(1, 'one')], 'a', a, cache)
    expect(a.asked).toHaveLength(1)
    const b2 = counting()
    await embedCards([card(1, 'one')], 'b', b2, cache)
    expect(b2.asked).toHaveLength(0)
  })

  it('forgets the embeddings of cards that are gone and of methods no plug-in has', async () => {
    const cards = [card(1, 'one'), card(2, 'two'), card(3, 'three')]
    await embedCards(cards, 'kept', counting(), cache)
    await embedCards(cards, 'gone', counting(), cache)
    expect(cache.methods()).toEqual(['gone', 'kept'])
    expect(cache.prune([1, 3], ['kept'])).toBe(4)
    expect(cache.methods()).toEqual(['kept'])
    const again = counting()
    await embedCards(cards, 'kept', again, cache)
    expect(again.asked).toEqual([['two\nback']])
  })

  it('stops between batches, and at once while waiting for one, when its signal is aborted', async () => {
    const stop = new AbortController()
    let calls = 0
    // the second batch never answers; the request stops anyway
    const hanging: Embedder = {
      embed: (_m, texts) => {
        if (++calls === 2) {
          stop.abort()
          return new Promise(() => {})
        }
        return Promise.resolve(texts.map(() => Float32Array.from([1, 0])))
      }
    }
    const cards = Array.from({ length: 200 }, (_, i) => card(i + 1, `card ${i}`))
    await expect(embedCards(cards, 'm', hanging, cache, undefined, stop.signal)).rejects.toThrow()
    expect(calls).toBe(2)
    // the first batch is kept
    const rest = counting()
    await embedCards(cards, 'm', rest, cache)
    expect(rest.asked.flat()).toHaveLength(136)
  })

  it('keeps what was embedded before a plug-in failed', async () => {
    let calls = 0
    const failing: Embedder = {
      embed: (_m, texts) => {
        if (++calls === 2) return Promise.reject(new Error('plug-in ended'))
        return Promise.resolve(texts.map(() => Float32Array.from([1, 0])))
      }
    }
    const cards = Array.from({ length: 100 }, (_, i) => card(i + 1, `card ${i}`))
    await expect(embedCards(cards, 'm', failing, cache)).rejects.toThrow('plug-in ended')
    const rest = counting()
    await embedCards(cards, 'm', rest, cache)
    expect(rest.asked.map((b) => b.length)).toEqual([36])
  })
})

describe('passage embeddings', () => {
  const vector = (x: number): Float32Array => Float32Array.from([x, 1, 0])
  const text = 'Neural nets › Training: gradients go down.'

  it('are found by their text, whatever note they are in, and not after the text changed', () => {
    cache.putPassages('m', [{ hash: passageHash(text), vector: vector(1) }])
    // a renamed or moved note, or another notes folder with the same note: the same text, the same hash
    expect(cache.passages('m').get(passageHash(text))).toEqual(vector(1))
    expect(cache.passages('m').has(passageHash(`${text} Edited.`))).toBe(false)
    expect(cache.passages('other').size).toBe(0)
  })

  it('forgets those no note has and those of methods no plug-in has', () => {
    const kept = passageHash('kept')
    const gone = passageHash('gone')
    cache.putPassages('m', [
      { hash: kept, vector: vector(1) },
      { hash: gone, vector: vector(2) }
    ])
    cache.putPassages('removed', [{ hash: kept, vector: vector(3) }])
    expect(cache.prunePassages([kept], ['m'])).toBe(2)
    expect([...cache.passages('m').keys()]).toEqual([kept])
    expect(cache.passages('removed').size).toBe(0)
  })

  it('stay when card embeddings are pruned, and card embeddings stay when passages are', () => {
    cache.put('m', [{ id: 1, hash: 'h', vector: vector(1) }])
    cache.putPassages('m', [{ hash: passageHash(text), vector: vector(2) }])
    cache.prune([], [])
    expect(cache.passageCount()).toBe(1)
    cache.put('m', [{ id: 1, hash: 'h', vector: vector(1) }])
    cache.prunePassages([], [])
    expect(cache.count()).toBe(1)
    expect(cache.passageCount()).toBe(0)
  })

  it('forgets only those of methods no plug-in has when the notes are not known', () => {
    cache.putPassages('m', [{ hash: passageHash('a'), vector: vector(1) }])
    cache.putPassages('removed', [{ hash: passageHash('a'), vector: vector(2) }])
    expect(cache.prunePassages(null, ['m'])).toBe(1)
    expect(cache.passages('m').size).toBe(1)
  })

  it('reads all card embeddings of a method at once, with their hashes', () => {
    cache.put('m', [
      { id: 1, hash: 'a', vector: vector(1) },
      { id: 2, hash: 'b', vector: vector(2) }
    ])
    cache.put('other', [{ id: 3, hash: 'c', vector: vector(3) }])
    expect(cache.all('m')).toEqual(
      new Map([
        [1, { hash: 'a', vector: vector(1) }],
        [2, { hash: 'b', vector: vector(2) }]
      ])
    )
  })
})

describe('embedding cards while search embeds them too', () => {
  it('does not embed again a card the cache got meanwhile', async () => {
    const cards = Array.from({ length: 100 }, (_, i) => card(i + 1, `card ${i}`))
    let calls = 0
    const embedder: Embedder = {
      embed: (method, texts) => {
        // after the first batch, another embedder (search) puts all the other cards into the cache
        if (++calls === 1) cache.put(method, cards.slice(64).map((c) => ({ id: c.id, hash: hashOf(method, embeddingText(c)), vector: Float32Array.from([1, 0]) })))
        return Promise.resolve(texts.map(() => Float32Array.from([1, 0])))
      }
    }
    const result = await embedCards(cards, 'm', embedder, cache)
    expect(calls).toBe(1)
    expect(result.size).toBe(100)
  })
})
