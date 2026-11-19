export interface ApiProvider {
  id: string
  name: string
  baseUrl: string
  model: string
}

export interface CliInstance {
  id: string
  kind: 'codex' | 'claude'
  name: string
  binary: string
  home: string
}

export interface AiSettings {
  defaultModels?: Record<string, string>
  instances?: CliInstance[]
  disabled?: string[]
  names?: Record<string, string>
  codex?: { binary: string; home: string }
  enabled: boolean
  active: string
  providers: ApiProvider[]
}

export const DEFAULT_AI: AiSettings = { enabled: true, active: 'claude', providers: [] }

export type AiChange =
  | { enabled: boolean }
  | { active: string }
  | { add: Omit<ApiProvider, 'id'>; apiKey: string }
  | { remove: string }
  | { toggle: string; on: boolean }
  | { rename: string; name: string }
  | { addInstance: Omit<CliInstance, 'id'>; defaultModel?: string }
  | { provider: string; defaultModel: string }
  | { id?: string; runtime: { binary: string; home: string } }
  | { edit: string; model: string; apiKey?: string }

export interface RuntimeStatus {
  version: string | null
  status: string
  binary: string
}

export function providerName(ai: AiSettings, id: string): string {
  return ai.names?.[id] || ai.instances?.find((p) => p.id === id)?.name || ai.providers.find((p) => p.id === id)?.name || (id === 'codex' ? 'Codex' : 'Claude')
}

export function providerKind(ai: AiSettings, id = ai.active): 'codex' | 'claude' | 'api' {
  if (id === 'codex' || id === 'claude') return id
  return ai.instances?.find((p) => p.id === id)?.kind ?? 'api'
}

export function defaultModelFor(ai: AiSettings, id = ai.active): string | null {
  return ai.providers.find((p) => p.id === id)?.model ?? ai.defaultModels?.[id] ?? null
}

export function runtimeFor(ai: AiSettings, id: string) {
  return id === 'codex' ? ai.codex : ai.instances?.find((p) => p.id === id)
}
