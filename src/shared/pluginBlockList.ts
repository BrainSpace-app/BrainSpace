export interface BlockedPlugin {
  id: string
  versions: string[] | null
  reason: string
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function isBlockedPlugin(value: unknown): value is BlockedPlugin {
  const { id, versions, reason } = (value ?? {}) as Partial<Record<keyof BlockedPlugin, unknown>>
  return isText(id) && isText(reason) && (versions === null || (Array.isArray(versions) && versions.every(isText)))
}

export const isBlockList = (value: unknown): value is BlockedPlugin[] => Array.isArray(value) && value.every(isBlockedPlugin)

export function blockedReason(blocked: readonly BlockedPlugin[], { id, version }: { id: string; version: string }): string | null {
  const entry = blocked.find((b) => b.id === id && (b.versions === null || b.versions.includes(version)))
  return entry ? `The BrainSpace plug-in registry blocked it: ${entry.reason}` : null
}
