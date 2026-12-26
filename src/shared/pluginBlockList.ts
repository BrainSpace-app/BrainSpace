export interface BlockedPlugin {
  id: string
  versions: string[] | null
  reason: string
}

export function blockedReason(blocked: readonly BlockedPlugin[], { id, version }: { id: string; version: string }): string | null {
  const entry = blocked.find((b) => b.id === id && (b.versions === null || b.versions.includes(version)))
  return entry ? `The BrainSpace plug-in registry blocked it: ${entry.reason}` : null
}
