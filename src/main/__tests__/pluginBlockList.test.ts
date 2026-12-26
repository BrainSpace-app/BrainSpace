import { describe, expect, it } from 'vitest'
import { loadBlockList } from '../pluginBlockList'

const answering = (answer: () => Response): typeof fetch => (() => Promise.resolve(answer())) as unknown as typeof fetch
const load = (answer: () => Response): ReturnType<typeof loadBlockList> => loadBlockList('https://registry.test/blocked.json', answering(answer))

describe('loading the block list', () => {
  it('returns the entries', async () => {
    const blocked = [{ id: 'voice', versions: null, reason: 'It uploads your notes.' }]
    expect(await load(() => Response.json(blocked))).toEqual(blocked)
  })

  it('fails instead of returning an empty list when the file is missing or cannot be read', async () => {
    await expect(load(() => new Response('', { status: 404 }))).rejects.toThrow('HTTP 404')
    await expect(load(() => Response.json({ blocked: [] }))).rejects.toThrow('unknown format')
    await expect(load(() => new Response('<html>'))).rejects.toThrow()
  })
})
