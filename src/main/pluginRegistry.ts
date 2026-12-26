import { createHash } from 'node:crypto'
import { parseBlocked, parseRegistry, type BlockedPlugin, type RegistryPlugin, type RegistryRelease } from '../shared/pluginRegistry'

const REGISTRY_URL = 'https://raw.githubusercontent.com/BrainSpace-labs/plugin-registry/main/registry.json'
const REGISTRY_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 600_000

export interface RegistryOptions {
  appVersion: () => Promise<string>
  onBlocked: (blocked: BlockedPlugin[]) => void
  url?: string
  fetchFile?: typeof fetch
}

async function readExactly(response: Response, size: number): Promise<Uint8Array | null> {
  if (!response.body) return null
  const chunks: Uint8Array[] = []
  let received = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    received += chunk.length
    if (received > size) return null
    chunks.push(chunk)
  }
  return received === size ? Buffer.concat(chunks) : null
}

export class PluginRegistry {
  private readonly url: string
  private readonly fetchFile: typeof fetch

  constructor(private readonly options: RegistryOptions) {
    this.url = options.url || REGISTRY_URL
    this.fetchFile = options.fetchFile ?? fetch
  }

  async list(): Promise<RegistryPlugin[]> {
    return (await this.releases()).map(({ plugin }) => plugin)
  }

  async download(id: string): Promise<Uint8Array> {
    const release = (await this.releases()).find(({ plugin }) => plugin.id === id)
    if (!release) throw new Error('This plug-in is no longer in the registry')
    const { plugin, downloadUrl, sha256 } = release
    if (plugin.unavailable) throw new Error(`${plugin.name} cannot be installed. ${plugin.unavailable}`)
    const failed = `${plugin.name} could not be downloaded`
    const response = await this.request(downloadUrl, DOWNLOAD_TIMEOUT_MS, failed)
    const bytes = await readExactly(response, plugin.size).catch((cause: unknown) => {
      throw new Error(`${failed}. Check your internet connection.`, { cause })
    })
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== sha256) {
      throw new Error(`${plugin.name} was not installed: the downloaded file is not the one listed in the registry.`)
    }
    return bytes
  }

  private async releases(): Promise<RegistryRelease[]> {
    const response = await this.request(this.url, REGISTRY_TIMEOUT_MS, 'The plug-in registry could not be loaded')
    const json: unknown = await response.json().catch(() => null)
    const releases = parseRegistry(json, await this.options.appVersion())
    this.options.onBlocked(parseBlocked(json))
    return releases
  }

  private async request(url: string, timeoutMs: number, failed: string): Promise<Response> {
    const response = await this.fetchFile(url, { signal: AbortSignal.timeout(timeoutMs) }).catch((cause: unknown) => {
      throw new Error(`${failed}. Check your internet connection.`, { cause })
    })
    if (!response.ok) throw new Error(`${failed} (HTTP ${response.status}).`)
    return response
  }
}
