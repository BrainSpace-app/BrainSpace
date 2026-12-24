import { refuseCredentials } from './address'
import { FileExists, safePath, type Files } from './files'

// The files of a sync target on a WebDAV server (Nextcloud, ownCloud, a NAS, …), with fetch only, so it also runs
// where there is no file system.

export interface WebdavOptions {
  /** The folder's address, e.g. https://cloud.example.org/remote.php/dav/files/ada/BrainSpace */
  url: string
  user: string
  password: string
  fetch?: typeof fetch
}

/** The address as it is used, or an error: the password must not travel unencrypted. */
export function webdavUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('Enter the address of the WebDAV folder, starting with https://')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('The WebDAV address must start with https://')
  refuseCredentials(url)
  url.hash = ''
  url.search = ''
  return url.href.replace(/\/+$/, '')
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

const decodeXml = (value: string): string =>
  value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== '#') return ENTITIES[name] ?? entity
    return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
  })

/** The decoded path an href of a listing stands for; throws when it is malformed. */
const hrefPath = (raw: string): string => {
  const href = decodeXml(raw.trim())
  return decodeURIComponent(/^https?:/i.test(href) ? new URL(href).pathname : href).replace(/\/+$/, '')
}

/** Whether a failed request failed because the server's TLS certificate is not trusted. */
const untrustedCertificate = (error: unknown): boolean => {
  for (let e = error, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, message } = e as { code?: unknown; message?: unknown }
    const said = [code, message].filter((part): part is string => typeof part === 'string').join(' ')
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(said)) return true
  }
  return false
}

const REFUSED: Record<number, string> = {
  401: 'The WebDAV server refused the user name or password: one of them is wrong.',
  403: 'The WebDAV server refused access (forbidden).',
  423: 'A file on the WebDAV server is locked.',
  507: 'The WebDAV server has no storage space left, or the account is over its quota.'
}

const encodePath = (path: string): string => safePath(path).map(encodeURIComponent).join('/')

export function webdavFiles(options: WebdavOptions): Files {
  const base = webdavUrl(options.url)
  const request = options.fetch ?? fetch
  const authorization = `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${options.user}:${options.password}`)))}`
  /** Folders known to exist. */
  const made = new Set<string>()

  const call = async (method: string, path: string, init: { body?: Uint8Array; headers?: Record<string, string> } = {}): Promise<Response> => {
    const url = path ? `${base}/${encodePath(path)}` : base
    let response: Response
    try {
      response = await request(url, {
        method,
        headers: { Authorization: authorization, ...init.headers },
        body: init.body as Uint8Array<ArrayBuffer> | undefined
      })
    } catch (e) {
      if (untrustedCertificate(e)) {
        throw new Error("The WebDAV server's certificate is not trusted. Servers with a self-signed certificate cannot be used.", { cause: e })
      }
      throw new Error(`The WebDAV server cannot be reached: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
    const refused = REFUSED[response.status]
    if (refused) throw new Error(refused)
    return response
  }
  const failed = (what: string, response: Response): Error => new Error(`The WebDAV server answered ${response.status} when ${what}.`)

  /** Makes the folder and the ones above it. */
  const makeFolder = async (dir: string): Promise<void> => {
    if (made.has(dir)) return
    const parts = dir ? dir.split('/') : []
    for (let i = 0; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/')
      if (made.has(path)) continue
      const response = await call('MKCOL', path)
      // 405: it exists already
      if (!response.ok && response.status !== 405) throw failed(`creating the folder ${path || '(the sync folder)'}`, response)
      made.add(path)
    }
  }

  return {
    async list(dir) {
      const response = await call('PROPFIND', dir, { headers: { Depth: '1' } })
      if (response.status === 404) return []
      if (!response.ok) throw failed('listing a folder', response)
      const self = decodeURIComponent(new URL(dir ? `${base}/${encodePath(dir)}` : base).pathname).replace(/\/+$/, '')
      const names: string[] = []
      for (const match of (await response.text()).matchAll(/<(?:[\w-]+:)?href[^>]*>([^<]+)<\/(?:[\w-]+:)?href>/gi)) {
        let path: string
        try {
          path = hrefPath(match[1])
        } catch {
          // a name the server escaped wrongly: leave that one out rather than fail the whole sync
          continue
        }
        if (path !== self && path.startsWith(`${self}/`)) names.push(path.slice(self.length + 1))
      }
      return names.filter((name) => name && !name.includes('/'))
    },
    async read(path) {
      const response = await call('GET', path)
      if (response.status === 404) return null
      if (!response.ok) throw failed('reading a file', response)
      return new Uint8Array(await response.arrayBuffer())
    },
    async write(path, data, options = {}) {
      safePath(path)
      const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream', ...(options.replace ? {} : { 'If-None-Match': '*' }) }
      const put = (): Promise<Response> => call('PUT', path, { body: data, headers })
      let response = made.has(path.slice(0, Math.max(path.lastIndexOf('/'), 0))) ? await put() : null
      if (!response || response.status === 404 || response.status === 409) {
        await makeFolder(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
        response = await put()
      }
      if (response.status === 412 && !options.replace) throw new FileExists(path)
      if (!response.ok) throw failed('writing a file', response)
    },
    async remove(path) {
      const response = await call('DELETE', path)
      if (!response.ok && response.status !== 404) throw failed('removing a file', response)
    }
  }
}
