import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GraphCard } from '../cardGraph'
import { EmbeddingCache, embedCards, embeddingText, type Embedder } from '../embeddings'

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
  it('shares note vectors across paths, invalidates edits and prunes only with the full set of notes', async () => {
    const embedder = counting()
    const first = { name: 'Cells', path: 'Cells.md', text: 'mitosis', links: [], hash: 'original' }
    const moved = { ...first, name: 'Division', path: 'Bio/Division.md' }
    const result = await embedCards([first, moved], 'm', embedder, cache)
    expect([...result.keys()]).toEqual(['note:Cells.md', 'note:Bio/Division.md'])
    expect(cache.prune([], ['m'])).toBe(0)
    await embedCards([moved], 'm', embedder, cache)
    await embedCards([{ ...moved, text: 'meiosis', hash: 'edited' }], 'm', embedder, cache)
    expect(embedder.asked).toEqual([['mitosis'], ['meiosis']])
    expect(cache.prune([], ['m'], ['edited'])).toBe(1)
    expect(cache.count()).toBe(1)
    cache.forget('m')
    expect(cache.count()).toBe(0)
  })

  it('embeds in batches with progress, normalized, and skips cards without text', async () => {
    const cards = [...Array.from({ length: 70 }, (_, i) => card(i + 1, `card ${i}`)), card(99, '<img src="x.png">', '')]
    const embedder = counting()
    const progress: string[] = []
    const result = await embedCards(cards, 'm', embedder, cache, ({ done, total }) => progress.push(`${done}/${total}`))
    expect(embedder.asked.map((batch) => batch.length)).toEqual([64, 6])
    expect(progress).toEqual(['0/70', '64/70', '70/70'])
    expect(result.size).toBe(70)
    expect(result.has('card:99')).toBe(false)
    const v = result.get('card:1')!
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
    expect([...result.keys()].sort()).toEqual(['card:1', 'card:2'])
    // the kept vector comes back as it was stored
    expect([...result.get('card:1')!]).toEqual([...(await embedCards([card(1, 'one')], 'm', counting(), cache)).get('card:1')!])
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
