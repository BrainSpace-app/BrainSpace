import { appTooOld, isExtensionPoint, PERMISSIONS, PLUGIN_API, PLUGIN_ID, type ExtensionPoint, type Permission } from './plugins'
import { parseVersion } from './version'

export const REGISTRY_SCHEMA = 2

export interface RegistryPlugin {
  id: string
  name: string
  version: string
  author: string
  description: string
  tags: string[]
  extends: ExtensionPoint[]
  permissions: Permission[]
  repository: string
  size: number
  deprecated: boolean
  unavailable: string | null
}

export interface RegistryRelease {
  plugin: RegistryPlugin
  downloadUrl: string
  sha256: string
}

export interface BlockedPlugin {
  id: string
  versions: string[] | null
  reason: string
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const isPermission = (value: unknown): value is Permission => typeof value === 'string' && Object.hasOwn(PERMISSIONS, value)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : [])

function unavailableReason(api: number, minAppVersion: string | undefined, appVersion: string): string | null {
  if (appTooOld(minAppVersion, appVersion)) return `Needs BrainSpace ${minAppVersion} or newer. This is ${appVersion}.`
  if (api > PLUGIN_API) return 'Needs a newer version of BrainSpace.'
  return null
}

function parseEntry(entry: unknown, appVersion: string): RegistryRelease | null {
  if (!isObject(entry) || !isObject(entry.versions) || !isText(entry.latest)) return null
  const release = entry.versions[entry.latest]
  if (!isObject(release)) return null
  const { id, name, repository, latest: version } = entry
  const { api, size, sha256, downloadUrl, minAppVersion } = release
  if (!isText(id) || !PLUGIN_ID.test(id) || !isText(name) || !parseVersion(version)) return null
  if (!isText(repository) || !repository.startsWith('https://github.com/')) return null
  if (typeof api !== 'number' || !Number.isSafeInteger(size) || (size as number) <= 0) return null
  if (!isText(downloadUrl) || !isText(sha256) || !/^[a-f0-9]{64}$/.test(sha256)) return null
  return {
    plugin: {
      id,
      name,
      version,
      author: isText(entry.author) ? entry.author : '',
      description: isText(entry.description) ? entry.description : '',
      tags: texts(entry.tags),
      extends: texts(release.extends).filter(isExtensionPoint),
      permissions: texts(release.permissions).filter(isPermission),
      repository,
      size: size as number,
      deprecated: entry.deprecated === true,
      unavailable: unavailableReason(api, isText(minAppVersion) ? minAppVersion : undefined, appVersion)
    },
    downloadUrl,
    sha256
  }
}

function parseBlockedEntry(entry: unknown): BlockedPlugin | null {
  if (!isObject(entry) || !isText(entry.id) || !isText(entry.reason)) return null
  if (entry.versions !== null && !Array.isArray(entry.versions)) return null
  return { id: entry.id, versions: entry.versions && texts(entry.versions), reason: entry.reason }
}

export function parseBlocked(json: unknown): BlockedPlugin[] {
  if (!isObject(json) || !Array.isArray(json.blocked)) return []
  return json.blocked.map(parseBlockedEntry).filter((entry) => entry !== null)
}

export function blockedReason(blocked: readonly BlockedPlugin[], { id, version }: { id: string; version: string }): string | null {
  const entry = blocked.find((b) => b.id === id && (b.versions === null || b.versions.includes(version)))
  return entry ? `The BrainSpace plug-in registry blocked it: ${entry.reason}` : null
}

export function parseRegistry(json: unknown, appVersion: string): RegistryRelease[] {
  if (!isObject(json) || !Array.isArray(json.plugins)) throw new Error('The plug-in registry cannot be read')
  if (json.schemaVersion !== REGISTRY_SCHEMA) throw new Error('The plug-in registry has a format this version of BrainSpace does not know. Update BrainSpace to browse plug-ins.')
  return json.plugins
    .map((entry) => parseEntry(entry, appVersion))
    .filter((release) => release !== null)
    .sort((a, b) => a.plugin.name.localeCompare(b.plugin.name))
}
