import { describe, expect, it } from 'vitest'
import { fromBase64, linkKeys, linkUrl, newLinkId, newLinkSecret, openLink, parseLink, sealLink, spaceName } from '../spaceLinks'
import { toBase64 } from '../../shared/base64'

const SECRET = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
const ID = '00112233445566778899aabbccddeeff'
const DOC = 's-11111111-2222-4333-8444-555555555555'
const PROOF = 't6tqMm5VtdA3dKGwxDT6Mz9q3RrNatpDmJAcjhY3gTE'
const PROOF_HASH = 'f250192fd14c1429fbe0ebc74f926a994319e679570a61d044357f56b8f1fef9'
const SEALED = 'BwcHBwcHBwcHBwcHpS1IRLg4YXmQwaklRUOZWuhdMMAGuXdwtS37fFPIyqn+zAXAwa21R03gcMg+XqFPrpAPF1H+1PqRxP5HA+j87FI3TH5bSheR08ILcoRC1fimRyuBXHr1OxyKe3h0XHQb98hy5SHIo2KqW8P46Yr6F9YCLEvUF4iM7us='
const LINK = `https://sync.example.org/join/${ID}#${SECRET}`

describe('links to shared spaces', () => {
  it('derive the proof and open the sealed keys as other implementations do', async () => {
    const link = parseLink(LINK)
    expect(link).toEqual({ serverUrl: 'https://sync.example.org', id: ID, secret: Uint8Array.from({ length: 32 }, (_, i) => i) })
    const { proof, proofHash, key } = await linkKeys(link)
    expect([proof, proofHash]).toEqual([PROOF, PROOF_HASH])
    expect(await openLink(key, DOC, ID, fromBase64(SEALED)!)).toEqual({ name: 'Algebra', keys: [{ id: '0123456789abcdef', raw: new Uint8Array(32).fill(9) }] })
  })

  it('open only for their document and id, and only unchanged', async () => {
    const link = { serverUrl: 'https://sync.example.org', id: newLinkId(), secret: newLinkSecret() }
    expect(parseLink(linkUrl(link))).toEqual(link)
    const { key } = await linkKeys(link)
    const content = { name: 'Algebra', keys: [{ id: '0123456789abcdef', raw: new Uint8Array(32).fill(1) }] }
    const sealed = await sealLink(key, DOC, link.id, content)
    expect(await openLink(key, DOC, link.id, sealed)).toEqual(content)
    expect(await openLink(key, DOC.replace('s-1', 's-2'), link.id, sealed)).toBeNull()
    expect(await openLink(key, DOC, newLinkId(), sealed)).toBeNull()
    expect(await openLink(key, DOC, link.id, sealed.with(20, sealed[20] ^ 1))).toBeNull()
    expect(await openLink((await linkKeys({ ...link, secret: newLinkSecret() })).key, DOC, link.id, sealed)).toBeNull()
    expect(await openLink(key, DOC, link.id, new Uint8Array(70_000))).toBeNull()
    expect(await openLink(key, DOC, link.id, new Uint8Array(3))).toBeNull()
  })

  it('refuse contents that are not a name with keys', async () => {
    const link = await linkKeys({ id: ID, secret: newLinkSecret() })
    for (const keys of [[], [{ id: '0123456789abcdef', raw: new Uint8Array(16) }], [{ id: '../../x', raw: new Uint8Array(32) }]]) {
      expect(await openLink(link.key, DOC, ID, await sealLink(link.key, DOC, ID, { name: 'x', keys }))).toBeNull()
    }
  })

  it('are read from an address on https, or on this computer', () => {
    expect(parseLink(`  https://example.org/sync/join/${ID}#${SECRET}\n`).serverUrl).toBe('https://example.org/sync')
    expect(parseLink(`http://127.0.0.1:8080/join/${ID}#${SECRET}`).serverUrl).toBe('http://127.0.0.1:8080')
    for (const bad of [
      '',
      null,
      'join me',
      `http://sync.example.org/join/${ID}#${SECRET}`,
      `javascript:/join/${ID}#${SECRET}`,
      `https://ada:secret@sync.example.org/join/${ID}#${SECRET}`,
      `https://sync.example.org/join/${ID}?next=x#${SECRET}`,
      `https://sync.example.org/join/${ID}`,
      `https://sync.example.org/join/${ID}#${SECRET.slice(1)}`,
      `https://sync.example.org/join/${ID}#${SECRET.slice(0, -1)}9`,
      `https://sync.example.org/join/${ID.slice(1)}#${SECRET}`,
      `https://sync.example.org/x/${ID}#${SECRET}`,
      `https://${'a'.repeat(3000)}.org/join/${ID}#${SECRET}`
    ]) expect(() => parseLink(bad), String(bad)).toThrow()
  })

  it('give a name that works as a folder', () => {
    expect(spaceName('Algebra & Analysis')).toBe('Algebra & Analysis')
    expect(spaceName('../../etc/passwd')).toBe('-..-etc-passwd')
    expect(spaceName(' .hidden. ')).toBe('hidden')
    expect(spaceName('a\u202egnp\u0000')).toBe('agnp')
    expect(spaceName('CON')).toBe('CON-')
    expect(spaceName(null)).toBe('Shared space')
    expect(new TextEncoder().encode(spaceName('ä'.repeat(500))).length).toBeLessThanOrEqual(200)
  })

  it('write base64 of any length', () => {
    const data = new Uint8Array(200_000).fill(255)
    expect(fromBase64(toBase64(data))).toEqual(data)
    expect(fromBase64('%')).toBeNull()
  })
})
