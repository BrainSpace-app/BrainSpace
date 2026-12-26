import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { PluginRegistry } from '../pluginRegistry'

const INDEX = 'https://registry.test/registry.json'
const DOWNLOAD = 'https://github.com/someone/voice/releases/download/v1.2.0/voice.bsplugin'
const archive = new TextEncoder().encode('the archive')
const sha256 = createHash('sha256').update(archive).digest('hex')

const release = { version: '1.2.0', api: 1, minAppVersion: null, extends: ['page', 'not.a.point'], permissions: ['network', 'everything'], downloadUrl: DOWNLOAD, sha256, size: archive.length }
const entry = {
  id: 'voice',
  name: 'Voice quiz',
  author: 'Ada',
  description: 'Study by voice.',
  latest: '1.2.0',
  tags: ['study'],
  deprecated: false,
  repository: 'https://github.com/someone/voice',
  versions: { '1.2.0': release }
}
const withRelease = (change: object): object => ({ ...entry, versions: { '1.2.0': { ...release, ...change } } })
const index = (...plugins: unknown[]): object => ({ schemaVersion: 2, plugins })

function registry(json: unknown, file: () => Response = () => new Response(archive)): PluginRegistry {
  const fetchFile = ((url: string) => Promise.resolve(url === INDEX ? Response.json(json) : file())) as unknown as typeof fetch
  return new PluginRegistry({ url: INDEX, fetchFile, appVersion: () => Promise.resolve('0.4.1') })
}

describe('listing', () => {
  it('shows the latest release, without points and permissions the app does not know', async () => {
    expect(await registry(index(entry)).list()).toEqual([
      {
        id: 'voice',
        name: 'Voice quiz',
        version: '1.2.0',
        author: 'Ada',
        description: 'Study by voice.',
        tags: ['study'],
        extends: ['page'],
        permissions: ['network'],
        repository: 'https://github.com/someone/voice',
        size: archive.length,
        deprecated: false,
        unavailable: null
      }
    ])
  })

  it('leaves out broken entries and keeps the others, sorted by name', async () => {
    const broken = [null, { id: 'x' }, { ...entry, id: '../evil' }, { ...entry, repository: 'javascript:alert(1)' }, { ...entry, latest: '9.0.0' }, withRelease({ sha256: 'abc' }), withRelease({ size: 0 })]
    const plugins = await registry(index(...broken, entry, { ...entry, id: 'atlas', name: 'Atlas' })).list()
    expect(plugins.map((p) => p.id)).toEqual(['atlas', 'voice'])
  })

  it('says why a plug-in does not fit this app', async () => {
    const reason = async (change: object): Promise<string | null> => (await registry(index(withRelease(change))).list())[0].unavailable
    expect(await reason({ minAppVersion: '0.4.1' })).toBeNull()
    expect(await reason({ minAppVersion: '0.5.0' })).toBe('Needs BrainSpace 0.5.0 or newer. This is 0.4.1.')
    expect(await reason({ api: 99 })).toBe('Needs a newer version of BrainSpace.')
  })

  it('refuses an index it cannot read', async () => {
    await expect(registry('nonsense').list()).rejects.toThrow('cannot be read')
    await expect(registry({ schemaVersion: 3, plugins: [] }).list()).rejects.toThrow('Update BrainSpace')
  })

  it('says so when the registry cannot be reached', async () => {
    const answering = (fetchFile: () => Promise<Response>): PluginRegistry =>
      new PluginRegistry({ url: INDEX, fetchFile: fetchFile as unknown as typeof fetch, appVersion: () => Promise.resolve('0.4.1') })
    await expect(answering(() => Promise.reject(new Error('offline'))).list()).rejects.toThrow('Check your internet connection')
    await expect(answering(() => Promise.resolve(new Response('', { status: 404 }))).list()).rejects.toThrow('HTTP 404')
  })
})

describe('downloading', () => {
  it('returns the file when it is the listed one', async () => {
    expect(new TextDecoder().decode(await registry(index(entry)).download('voice'))).toBe('the archive')
  })

  it('refuses a file that differs from the listed one', async () => {
    const other = (text: string): (() => Response) => () => new Response(text)
    await expect(registry(index(entry), other('THE ARCHIVE')).download('voice')).rejects.toThrow('not the one listed')
    await expect(registry(index(entry), other('the')).download('voice')).rejects.toThrow('not the one listed')
    await expect(registry(index(entry), other('the archive and more')).download('voice')).rejects.toThrow('not the one listed')
  })

  it('refuses a plug-in that is not listed or does not fit, without downloading it', async () => {
    const unexpected = (): Response => {
      throw new Error('downloaded')
    }
    await expect(registry(index(), unexpected).download('voice')).rejects.toThrow('no longer in the registry')
    await expect(registry(index(withRelease({ minAppVersion: '9.0.0' })), unexpected).download('voice')).rejects.toThrow('Needs BrainSpace 9.0.0')
  })

  it('says so when the download fails', async () => {
    await expect(registry(index(entry), () => new Response('', { status: 404 })).download('voice')).rejects.toThrow('Voice quiz could not be downloaded (HTTP 404)')
  })
})
