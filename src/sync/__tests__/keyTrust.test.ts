import { describe, expect, it } from 'vitest'
import { createVault, EncryptedCodec, KeysNotTrusted, readKeyPair, readOwners, wrapForUser, writeOwners, writeVerified, type KeyPair, type KeyStore, type KeyTrust, type KnownKeys, type VaultStore } from '../crypto'

const DOC = 'd-00000000-1111'
const COST = { memory: 64, iterations: 1, parallelism: 1 }
const raw = (byte: number): Uint8Array => new Uint8Array(32).fill(byte)
const idOf = (byte: number): string => byte.toString(16).padStart(2, '0').repeat(8)
const keyOf = (blob: Uint8Array): string => Buffer.from(blob.subarray(4, 12)).toString('hex')
const CARD = new TextEncoder().encode('a card')

interface Person {
  vault: Uint8Array
  pair: KeyPair
  where: VaultStore
}

async function person(): Promise<Person> {
  let stored: Uint8Array | null = null
  const where: VaultStore = { read: () => Promise.resolve(stored), write: (data) => Promise.resolve(void (stored = data)) }
  const vault = await createVault(where, 'a sync password', COST, { keyPair: true })
  return { vault, where, pair: (await readKeyPair(where, vault))! }
}

class Listed implements KeyStore {
  keys: { id: string; wrapped: Uint8Array }[] = []
  list = (): Promise<string[]> => Promise.resolve(this.keys.map((key) => key.id))
  read = (_doc: string, id: string): Promise<Uint8Array | null> => Promise.resolve(this.keys.find((key) => key.id === id)?.wrapped ?? null)
  write = (_doc: string, id: string, wrapped: Uint8Array): Promise<void> => {
    const known = this.keys.find((key) => key.id === id)
    if (known) known.wrapped = wrapped
    else this.keys.unshift({ id, wrapped })
    return Promise.resolve()
  }
}

type Rule = ReturnType<KeyTrust['unproven']>

function codecOf(who: Person, store: KeyStore, rule: Rule, senders: string[] = [], state: { known: KnownKeys | null } = { known: null }): EncryptedCodec {
  return new EncryptedCodec(store, who.vault, who.pair, { unproven: () => rule, senders: () => Promise.resolve(senders), known: () => state.known, remember: (_doc, keys) => void (state.known = keys) })
}

async function sealedBy(byte: number, id = idOf(byte)): Promise<Uint8Array> {
  const someone = await person()
  const store = new Listed()
  const codec = new EncryptedCodec(store, someone.vault)
  await store.write(DOC, id, (await codec.wrapKeys(DOC, [{ id, raw: raw(byte) }]))[0].wrapped)
  return codec.seal(DOC, 'update', CARD)
}

it('makes one key for a new document, also when many files ask for it at once', async () => {
  const { vault } = await person()
  const listed = new Listed()
  const codec = new EncryptedCodec(listed, vault)
  const ids = await Promise.all(Array.from({ length: 50 }, (_, i) => codec.mediaIds(DOC, i.toString(16).padStart(64, '0'))))
  expect(listed.keys).toHaveLength(1)
  expect(new Set(ids.flat()).size).toBe(50)
})

describe('which keys of a document count', () => {
  it('takes a new key from the owner, and none that anyone could have made', async () => {
    const [ada, bob, server] = [await person(), await person(), await person()]
    for (const rule of ['refuse', 'refuse-and-wait', 'read'] as const) {
      const store = new Listed()
      const codec = codecOf(bob, store, rule, [ada.pair.publicKey])
      await store.write(DOC, idOf(1), await wrapForUser(bob.pair.publicKey, DOC, idOf(1), raw(1), ada.pair))
      expect(keyOf(await codec.seal(DOC, 'update', CARD))).toBe(idOf(1))
      await store.write(DOC, idOf(2), await wrapForUser(bob.pair.publicKey, DOC, idOf(2), raw(2)))
      await store.write(DOC, idOf(3), await wrapForUser(bob.pair.publicKey, DOC, idOf(3), raw(3), server.pair))
      await codec.reload(DOC)
      expect(keyOf(await codec.seal(DOC, 'update', CARD))).toBe(idOf(1))
      expect((await codec.open(DOC, 'update', await sealedBy(2))) !== null).toBe(rule === 'read')
      await store.write(DOC, idOf(4), await wrapForUser(bob.pair.publicKey, DOC, idOf(4), raw(4), ada.pair))
      await codec.reload(DOC)
      expect(keyOf(await codec.seal(DOC, 'update', CARD))).toBe(idOf(4))
    }
  })

  it('takes no copy of the owner under another id, document or for another member', async () => {
    const [ada, bob, eve] = [await person(), await person(), await person()]
    const forEve = await wrapForUser(eve.pair.publicKey, DOC, idOf(1), raw(1), ada.pair)
    const otherDoc = await wrapForUser(bob.pair.publicKey, 'd-22222222', idOf(1), raw(1), ada.pair)
    const otherId = await wrapForUser(bob.pair.publicKey, DOC, idOf(2), raw(1), ada.pair)
    const backwards = await wrapForUser(ada.pair.publicKey, DOC, idOf(1), raw(1), bob.pair)
    for (const wrapped of [forEve, otherDoc, otherId, backwards]) {
      const store = new Listed()
      await store.write(DOC, idOf(1), wrapped)
      await expect(codecOf(bob, store, 'refuse-and-wait', [ada.pair.publicKey]).seal(DOC, 'update', CARD)).rejects.toThrow(KeysNotTrusted)
    }
  })

  it('opens a copy with the owner’s mark as one without it, so older apps can read it', async () => {
    const [ada, bob] = [await person(), await person()]
    const store = new Listed()
    await store.write(DOC, idOf(1), await wrapForUser(bob.pair.publicKey, DOC, idOf(1), raw(1), ada.pair))
    expect((await new EncryptedCodec(store, bob.vault, bob.pair).rawKeys(DOC))[0].raw).toEqual(raw(1))
  })

  it('makes a key of its own for a new deck the server put a key into, and does not read with that one', async () => {
    const ada = await person()
    const store = new Listed()
    await store.write(DOC, idOf(2), await wrapForUser(ada.pair.publicKey, DOC, idOf(2), raw(2)))
    const codec = codecOf(ada, store, 'known')
    const sealed = await codec.seal(DOC, 'update', CARD)
    expect(keyOf(sealed)).not.toBe(idOf(2))
    expect(await codec.open(DOC, 'update', await sealedBy(2))).toBeNull()
  })

  it('reads a deck taken over earlier but sends nothing until a device that knew it kept its keys', async () => {
    const ada = await person()
    const store = new Listed()
    await store.write(DOC, idOf(2), await wrapForUser(ada.pair.publicKey, DOC, idOf(2), raw(2)))
    const fresh = codecOf(ada, store, 'known')
    expect(await fresh.open(DOC, 'update', await sealedBy(2))).toEqual(CARD)
    expect(fresh.lacksTrustedKey(DOC)).toBe(true)
    expect(fresh.lacksOwnCopies(DOC)).toBe(false)
    await expect(fresh.seal(DOC, 'update', CARD)).rejects.toThrow(KeysNotTrusted)

    const earlier = codecOf(ada, store, 'adopt')
    expect(keyOf(await earlier.seal(DOC, 'update', CARD))).toBe(idOf(2))
    expect(earlier.lacksOwnCopies(DOC)).toBe(true)
    await earlier.keepOwnCopies(DOC)
    await fresh.reload(DOC)
    expect(fresh.lacksTrustedKey(DOC)).toBe(false)
    expect(keyOf(await fresh.seal(DOC, 'update', CARD))).toBe(idOf(2))
  })

  it('does not go back to an older key when the server lists it first or alone', async () => {
    const ada = await person()
    const store = new Listed()
    const state: { known: KnownKeys | null } = { known: null }
    const codec = codecOf(ada, store, 'refuse', [], state)
    const wrapped = await codec.wrapKeys(DOC, [1, 2].map((byte) => ({ id: idOf(byte), raw: raw(byte) })))
    for (const key of wrapped) {
      await store.write(DOC, key.id, key.wrapped)
      await codec.reload(DOC)
    }
    store.keys.reverse()
    const again = codecOf(ada, store, 'refuse', [], state)
    expect(keyOf(await again.seal(DOC, 'update', CARD))).toBe(idOf(2))
    store.keys = store.keys.filter((key) => key.id === idOf(1))
    await again.reload(DOC)
    await expect(again.seal(DOC, 'update', CARD)).rejects.toThrow(KeysNotTrusted)
    expect(again.withoutTrustedKey()).toEqual([DOC])
  })

  it('takes a new key also when the server lists the known one first', async () => {
    const ada = await person()
    const store = new Listed()
    const state: { known: KnownKeys | null } = { known: null }
    const codec = codecOf(ada, store, 'refuse', [], state)
    const [first, second] = await codec.wrapKeys(DOC, [1, 2].map((byte) => ({ id: idOf(byte), raw: raw(byte) })))
    await store.write(DOC, first.id, first.wrapped)
    await codec.reload(DOC)
    store.keys.push(second)
    await codec.reload(DOC)
    expect(keyOf(await codec.seal(DOC, 'update', CARD))).toBe(idOf(2))
    await codec.reload(DOC)
    expect(keyOf(await codecOf(ada, store, 'refuse', [], state).seal(DOC, 'update', CARD))).toBe(idOf(2))
  })

  it('keeps the owners’ keys in the vault, beside the verified members', async () => {
    const { where, vault } = await person()
    await writeOwners(where, vault, (owners) => ({ ...owners, [DOC]: 'a key' }))
    await writeVerified(where, vault, (records) => records)
    expect(await readOwners(where, vault)).toEqual({ [DOC]: 'a key' })
    expect(new TextDecoder().decode((await where.read())!)).not.toContain('a key')
  })
})
