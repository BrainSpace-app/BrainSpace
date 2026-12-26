import { lookup } from 'node:dns'
import type { IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { LookupFunction } from 'node:net'
import { isNetHost, netPermission, type Permission } from '../shared/plugins'
import { isLocal } from './imageDownload'

const MB = 1024 * 1024
export const MAX_OPEN_REQUESTS = 8
export const MAX_BODY_BYTES = 5 * MB
export const MAX_ANSWER_BYTES = 50 * MB
export const PART_BYTES = 64 * 1024
const MAX_REDIRECTS = 5
const SERVER_SECONDS = 120
const READER_SECONDS = 60

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const METHODS_WITHOUT_BODY = ['GET', 'HEAD']
const REDIRECTS = [301, 302, 303, 307, 308]
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/
const BYTES = /^[\0-\xff]*$/
const REFUSED_HEADERS = /^(host|connection|keep-alive|content-length|transfer-encoding|te|trailer|upgrade|expect|accept-encoding|proxy-.*)$/
const SIGN_IN_HEADERS = ['authorization', 'cookie']
const BODY_HEADERS = ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length']
const NOT_OPEN = 'This request is not open: it has ended, was cancelled or was not read for a while'

class PluginFetchError extends Error {}
class LocalAddressError extends Error {}

export interface Outgoing {
  method: string
  headers: Record<string, string>
  body: Buffer | null
  signal: AbortSignal
}

export type Send = (url: URL, outgoing: Outgoing) => Promise<IncomingMessage>

type Resolve = (name: string, options: { all: true }, done: (error: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void) => void

export const publicLookup =
  (resolve: Resolve = lookup): LookupFunction =>
  (name, options, done) =>
    resolve(name, { ...options, all: true }, (error, addresses) => {
      const problem = error ?? (addresses.some(({ address }) => isLocal(address.split('%')[0])) ? new LocalAddressError('This name leads to this computer or the local network') : null)
      if (problem) return done(problem, [])
      if (options.all) return done(null, addresses)
      done(null, addresses[0].address, addresses[0].family)
    })

export const sendOverHttps: Send = (url, { method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    httpsRequest(url, { method, headers, signal, agent: false, lookup: publicLookup() })
      .on('error', reject)
      .on('response', resolve)
      .end(body ?? undefined)
  })

interface OpenRequest {
  host: string
  abort: AbortController
  timer?: ReturnType<typeof setTimeout>
  parts?: AsyncIterator<string>
  reading: boolean
}

export interface PluginAnswer {
  id: number
  status: number
  headers: Record<string, string>
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const without = (headers: Record<string, string>, names: readonly string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !names.includes(name)))

function readHeaders(value: unknown): Record<string, string> {
  if (!isObject(value)) throw new PluginFetchError('The headers of a request must be an object of texts')
  const entries = Object.entries(value).map(([given, text]): [string, string] => {
    const name = given.toLowerCase()
    if (!HEADER_NAME.test(name)) throw new PluginFetchError('A header of the request has a name that is not valid')
    if (REFUSED_HEADERS.test(name)) throw new PluginFetchError(`A plug-in may not set the header “${name}”`)
    if (typeof text !== 'string' || !HEADER_VALUE.test(text)) throw new PluginFetchError(`The header “${name}” must be one line of text`)
    return [name, text]
  })
  return Object.fromEntries(entries)
}

function readBody(value: unknown): Buffer {
  if (typeof value !== 'string' || !BYTES.test(value)) throw new PluginFetchError('The body of a request must be a string with one character from 0 to 255 for each byte')
  if (value.length > MAX_BODY_BYTES) throw new PluginFetchError(`The body of a request can have at most ${MAX_BODY_BYTES / MB} MB`)
  return Buffer.from(value, 'latin1')
}

function readRequest(value: unknown): { url: URL; method: string; headers: Record<string, string>; body: Buffer | null } {
  if (!isObject(value) || typeof value.url !== 'string' || !URL.canParse(value.url)) throw new PluginFetchError('fetch.open needs the url of the request')
  const method = typeof value.method === 'string' ? value.method.toUpperCase() : (value.method ?? 'GET')
  if (typeof method !== 'string' || !METHODS.includes(method)) throw new PluginFetchError(`The method of a request must be one of ${METHODS.join(', ')}`)
  const body = value.body === undefined || value.body === null ? null : readBody(value.body)
  if (body && METHODS_WITHOUT_BODY.includes(method)) throw new PluginFetchError(`A request with ${method} cannot have a body`)
  return { url: new URL(value.url), method, headers: readHeaders(value.headers ?? {}), body }
}

async function* partsOf(response: IncomingMessage): AsyncGenerator<string> {
  let total = 0
  for await (const chunk of response as AsyncIterable<Buffer>) {
    total += chunk.length
    if (total > MAX_ANSWER_BYTES) throw new PluginFetchError(`The answer is larger than ${MAX_ANSWER_BYTES / MB} MB`)
    for (let at = 0; at < chunk.length; at += PART_BYTES) yield chunk.subarray(at, at + PART_BYTES).toString('latin1')
  }
}

export class PluginFetches {
  private readonly requests = new Map<number, OpenRequest>()
  private lastId = 0

  constructor(
    private readonly permissions: readonly Permission[],
    private readonly send: Send = sendOverHttps
  ) {}

  async open(value: unknown): Promise<PluginAnswer> {
    const { url, ...outgoing } = readRequest(value)
    this.check(url)
    if (this.requests.size >= MAX_OPEN_REQUESTS) throw new PluginFetchError(`A plug-in can have at most ${MAX_OPEN_REQUESTS} requests open at a time`)
    const id = ++this.lastId
    const request: OpenRequest = { host: url.hostname, abort: new AbortController(), reading: false }
    this.requests.set(id, request)
    this.waitForServer(id, request)
    try {
      const response = await this.follow(request, url, { ...outgoing, signal: request.abort.signal })
      request.abort.signal.throwIfAborted()
      request.parts = partsOf(response)
      this.waitForReader(id, request)
      const headers = Object.entries(response.headers).map(([name, text]) => [name, Array.isArray(text) ? text.join(', ') : text])
      return { id, status: response.statusCode ?? 0, headers: Object.fromEntries(headers) as Record<string, string> }
    } catch (error) {
      throw this.failed(id, request, error)
    }
  }

  async read(id: unknown): Promise<string | null> {
    const request = this.requests.get(id as number)
    if (!request?.parts) throw new PluginFetchError(NOT_OPEN)
    if (request.reading) throw new PluginFetchError('fetch.read is already waiting for the next part of this request')
    request.reading = true
    this.waitForServer(id as number, request)
    try {
      const next = await request.parts.next()
      request.abort.signal.throwIfAborted()
      request.reading = false
      if (next.done) {
        this.close(id as number, NOT_OPEN)
        return null
      }
      this.waitForReader(id as number, request)
      return next.value
    } catch (error) {
      throw this.failed(id as number, request, error)
    }
  }

  cancel(id: unknown): void {
    this.close(id as number, 'The request was cancelled')
  }

  stop(): void {
    for (const id of [...this.requests.keys()]) this.close(id, 'The plug-in has stopped')
  }

  private check(url: URL, redirectedFrom?: string): void {
    if (url.protocol !== 'https:') throw new PluginFetchError('A plug-in can connect only over https')
    if (url.username || url.password) throw new PluginFetchError('The address of a request cannot have a name or password in it')
    if (url.port) throw new PluginFetchError('A plug-in can connect only on the standard port of https')
    if (!isNetHost(url.hostname)) throw new PluginFetchError('A plug-in can connect only to named hosts on the internet, not to an IP address or this computer')
    const needed = netPermission(url.hostname)
    if (this.permissions.includes(needed)) return
    const cause = redirectedFrom ? `${redirectedFrom} redirects to ${url.hostname}. ` : ''
    throw new PluginFetchError(`${cause}The plug-in needs the permission “${needed}” in plugin.json (api 2) to connect to it`)
  }

  private async follow(request: OpenRequest, start: URL, first: Outgoing): Promise<IncomingMessage> {
    let url = start
    let outgoing = first
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      outgoing.signal.throwIfAborted()
      const response = await this.send(url, { ...outgoing, headers: { ...outgoing.headers, 'accept-encoding': 'identity', ...(outgoing.body && { 'content-length': String(outgoing.body.length) }) } })
      response.on('error', () => {})
      const { location } = response.headers
      const status = response.statusCode ?? 0
      if (!REDIRECTS.includes(status) || !location) return response
      response.destroy()
      if (!URL.canParse(location, url.href)) throw new PluginFetchError(`${url.hostname} redirects to an address that is not valid`)
      const next = new URL(location, url)
      this.check(next, url.hostname)
      if ((status === 303 && outgoing.method !== 'HEAD') || (status < 303 && outgoing.method === 'POST')) {
        outgoing = { ...outgoing, method: 'GET', body: null, headers: without(outgoing.headers, BODY_HEADERS) }
      }
      if (next.hostname !== url.hostname) outgoing = { ...outgoing, headers: without(outgoing.headers, SIGN_IN_HEADERS) }
      url = next
      request.host = next.hostname
    }
    throw new PluginFetchError(`${start.hostname} redirects too often`)
  }

  private waitForServer(id: number, request: OpenRequest): void {
    this.closeAfter(id, request, SERVER_SECONDS, () => `${request.host} sent nothing for ${SERVER_SECONDS} seconds`)
  }

  private waitForReader(id: number, request: OpenRequest): void {
    this.closeAfter(id, request, READER_SECONDS, () => NOT_OPEN)
  }

  private closeAfter(id: number, request: OpenRequest, seconds: number, reason: () => string): void {
    clearTimeout(request.timer)
    request.timer = setTimeout(() => this.close(id, reason()), seconds * 1000)
  }

  private close(id: number, reason: string): void {
    const request = this.requests.get(id)
    if (!request) return
    clearTimeout(request.timer)
    this.requests.delete(id)
    request.abort.abort(new PluginFetchError(reason))
  }

  private failed(id: number, { abort, host }: OpenRequest, error: unknown): Error {
    const known: unknown = abort.signal.aborted ? abort.signal.reason : error
    this.close(id, NOT_OPEN)
    if (known instanceof PluginFetchError) return known
    if (known instanceof LocalAddressError) return new PluginFetchError(`${host} leads to this computer or the local network, where a plug-in cannot connect`)
    const code = (known as NodeJS.ErrnoException | null)?.code
    return new PluginFetchError(`Could not get an answer from ${host}${code ? ` (${code})` : ''}`)
  }
}
