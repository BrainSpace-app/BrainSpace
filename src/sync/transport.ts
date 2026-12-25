// Where the sync keeps the documents: a folder, a WebDAV server, later BrainSpace's own server. A target only stores
// and returns bytes; merging happens in the app (engine.ts).

export interface Pulled {
  /** Yjs updates (or whole states) the caller has not seen, in any order. */
  updates: Uint8Array[]
  /** Where to continue the next time; the transport's own format. */
  cursor: string | null
  /**
   * The target had the document and no longer has it for this user: a deck someone shared and took back, or one the
   * user left. What is here of it is then the user's own copy.
   */
  gone?: boolean
  /** Where each update came from, to name one that cannot be used. */
  sources?: string[]
}

export type TransferStage = `${'documents' | 'files' | 'images'}-${'in' | 'out'}`

export const ELSEWHERE = 'elsewhere'

export interface ExpectedTransfer {
  id: string
  size: number | null
}

export interface SyncTransport {
  expect?: (stage: TransferStage, doc: string, transfers: readonly ExpectedTransfer[], target?: string) => void
  /** The ids of the documents the target holds. */
  listDocs(): Promise<string[]>
  /** What the target got for the document since `cursor` (null: everything). */
  pull(doc: string, cursor: string | null): Promise<Pulled>
  push(doc: string, update: Uint8Array): Promise<void>
  /** Whether the user may change the document; false for one that is shared with them for reading only. */
  canWrite?(doc: string): boolean
  decidesAccess?: boolean
  /** Whether the target would like the document's whole state, to replace many small updates. */
  wantsSnapshot?(doc: string): boolean
  /** Replaces the target's updates of the document by `state`; whether it was stored (false: read the document first). */
  snapshot?(doc: string, state: Uint8Array): Promise<boolean>
  /** For each image of the document, by the SHA-256 of its content, whether the target has it. */
  hasMedia(doc: string, hashes: readonly string[]): Promise<boolean[]>
  getMedia(doc: string, hash: string): Promise<Uint8Array | null>
  putMedia(doc: string, hash: string, data: Uint8Array): Promise<void>
  /** Deletes one image of the document by its id; an image that is not there counts as deleted (the owner, on a sync server). */
  deleteMedia?(doc: string, id: string): Promise<void>
  /** Calls `onEvent` with the event's kind (`doc` when the target may have something new; `presence` carries data); returns how to stop. */
  watch?(onEvent: (kind: string, data?: string) => void): () => void
  /** Tells the document's other members something about the caller, encrypted (a sync server's presence). */
  sendPresence?(doc: string, data: Uint8Array): Promise<void>
  /** Deletes one update of the document, e.g. one that does not apply for a member (the owner, on a sync server). */
  deleteUpdate?(doc: string, seq: number): Promise<void>
}

/**
 * The image files on this device, by name: the desktop's MediaStore, or the mobile app's folder, which only the window
 * reaches (so reading and writing may answer later, and `has` knows the names read by the last `refresh`).
 */
export interface SyncMedia {
  has(name: string): boolean
  size?(name: string): number | null
  read(name: string): Uint8Array | null | Promise<Uint8Array | null>
  write(name: string, data: Uint8Array): void | Promise<void>
  /** Reads again which files there are; called before the images are looked at. */
  refresh?(): Promise<void>
}

const hex = (data: ArrayBuffer): string => [...new Uint8Array(data)].map((b) => b.toString(16).padStart(2, '0')).join('')

export const sha256 = async (data: Uint8Array): Promise<string> => hex(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))

/** A target in memory, for tests: what one engine pushes, the others pull. */
export class MemoryTransport implements SyncTransport {
  readonly docs = new Map<string, Uint8Array[]>()
  readonly media = new Map<string, Uint8Array>()

  listDocs(): Promise<string[]> {
    return Promise.resolve([...this.docs.keys()])
  }

  pull(doc: string, cursor: string | null): Promise<Pulled> {
    const all = this.docs.get(doc) ?? []
    return Promise.resolve({ updates: all.slice(Number(cursor ?? 0)), cursor: String(all.length) })
  }

  push(doc: string, update: Uint8Array): Promise<void> {
    this.docs.set(doc, [...(this.docs.get(doc) ?? []), update])
    return Promise.resolve()
  }

  hasMedia(doc: string, hashes: readonly string[]): Promise<boolean[]> {
    return Promise.resolve(hashes.map((hash) => this.media.has(`${doc}/${hash}`)))
  }

  getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.media.get(`${doc}/${hash}`) ?? null)
  }

  putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
    this.media.set(`${doc}/${hash}`, data)
    return Promise.resolve()
  }
}
