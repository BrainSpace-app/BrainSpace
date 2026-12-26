import { createDecoder, hasContent, readTailAsUint8Array, readVarString, readVarUint } from 'lib0/decoding'
import { createEncoder, toUint8Array, writeUint8Array, writeVarString, writeVarUint } from 'lib0/encoding'
import ReconnectingSocket from 'partysocket/ws'

const FROM_SERVER = { alive: 0, update: 1, changed: 2, presence: 3, invitations: 4, behind: 5 }
const TO_SERVER = { watch: 1, presence: 2 }

const SILENT_MS = 60_000
const LATE_ANSWER_MS = 10_000
const TRIES_TO_OPEN = 3

export interface SocketEvents {
  opened(): void
  closed(): void
  watching(docs: readonly string[]): void
  updated(doc: string, seq: number, update: Uint8Array): void
  changed(doc: string): void
  presence(doc: string, from: string, data: Uint8Array): void
  invitations(): void
  behind(): void
  blocked(): void
}

export class ServerSocket {
  private readonly socket: ReconnectingSocket
  private silent: ReturnType<typeof setTimeout> | undefined
  private isOpen = false
  private hasOpened = false
  private tries = 0
  private unanswered: (readonly string[])[] = []
  private answered: { docs: readonly string[]; at: number } | null = null

  constructor(address: string, ticket: () => Promise<string>, private readonly on: SocketEvents) {
    const url = async (): Promise<string> => {
      const opened = `${address.replace(/^http/, 'ws')}/api/v1/socket?ticket=${encodeURIComponent(await ticket())}`
      this.tries++
      return opened
    }
    this.socket = new ReconnectingSocket(url, [], {
      minReconnectionDelay: 1000,
      maxReconnectionDelay: 60_000,
      reconnectionDelayGrowFactor: 2,
      connectionTimeout: 15_000,
      maxEnqueuedMessages: 0
    })
    this.socket.binaryType = 'arraybuffer'
    this.socket.onmessage = ({ data }) => this.receive(new Uint8Array(data as ArrayBuffer))
    this.socket.onclose = () => this.closed()
    this.socket.onerror = () => {
      if (!this.hasOpened && this.tries >= TRIES_TO_OPEN) this.on.blocked()
    }
  }

  watch(docs: readonly string[], added: readonly string[]): void {
    const message = createEncoder()
    writeVarUint(message, TO_SERVER.watch)
    for (const doc of docs) writeVarString(message, doc)
    if (this.send(toUint8Array(message))) this.unanswered.push(added)
  }

  sendPresence(doc: string, data: Uint8Array): boolean {
    const message = createEncoder()
    writeVarUint(message, TO_SERVER.presence)
    writeVarString(message, doc)
    writeUint8Array(message, data)
    return this.send(toUint8Array(message))
  }

  close(): void {
    clearTimeout(this.silent)
    this.socket.close()
  }

  private send(message: Uint8Array): boolean {
    return this.isOpen && this.socket.send(message as Uint8Array<ArrayBuffer>)
  }

  private closed(): void {
    clearTimeout(this.silent)
    if (!this.isOpen) return
    this.isOpen = false
    this.unanswered = []
    this.answered = null
    this.on.closed()
  }

  private receive(message: Uint8Array): void {
    clearTimeout(this.silent)
    this.silent = setTimeout(() => this.socket.reconnect(), SILENT_MS)
    try {
      this.read(message)
    } catch {
      return
    }
  }

  private read(message: Uint8Array): void {
    const from = createDecoder(message)
    if (!hasContent(from)) return
    switch (readVarUint(from)) {
      case FROM_SERVER.alive:
        return this.alive()
      case FROM_SERVER.update:
        return this.on.updated(readVarString(from), readVarUint(from), readTailAsUint8Array(from))
      case FROM_SERVER.changed:
        return this.on.changed(readVarString(from))
      case FROM_SERVER.presence:
        return this.on.presence(readVarString(from), readVarString(from), readTailAsUint8Array(from))
      case FROM_SERVER.invitations:
        return this.on.invitations()
      case FROM_SERVER.behind:
        return this.on.behind()
    }
  }

  private alive(): void {
    if (!this.isOpen) {
      this.isOpen = this.hasOpened = true
      return this.on.opened()
    }
    const docs = this.unanswered.shift()
    if (docs) {
      this.answered = { docs, at: performance.now() }
      return this.on.watching(docs)
    }
    const last = this.answered
    this.answered = null
    if (last && performance.now() - last.at < LATE_ANSWER_MS) this.on.watching(last.docs)
  }
}
