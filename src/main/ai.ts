import { listCodexModels } from './codexModels'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { promisify } from 'node:util'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { DEFAULT_AI, defaultModelFor, providerKind, runtimeFor, type AiChange, type AiSettings, type ApiProvider, type RuntimeStatus } from '../shared/ai'
import type { ChatModel } from '../shared/chat'
import type { Service } from './service'

export const AI_SETTING = 'aiProviders'
interface StoredAi extends AiSettings {
  keys: Record<string, string>
}
export function aiSettings(service: Service): StoredAi {
  return (service.settings()[AI_SETTING] as StoredAi | undefined) ?? { ...DEFAULT_AI, keys: {} }
}

export function publicAi({ enabled, active, providers, names, codex, disabled, instances, defaultModels }: AiSettings): AiSettings {
  return { enabled, active, providers, names, codex, disabled, instances, defaultModels }
}

export function changeAi(current: StoredAi, change: AiChange): StoredAi {
  const ids = ['codex', 'claude', ...current.providers.map((p) => p.id), ...(current.instances ?? []).map((p) => p.id)]
  const disabled = current.disabled ?? []
  if ('addInstance' in change) {
    const entry = change.addInstance
    if (!entry.name.trim() || !['codex', 'claude'].includes(entry.kind)) throw new Error('Choose a CLI and enter a display name.')
    const instance = { ...entry, name: entry.name.trim(), id: crypto.randomUUID(), binary: entry.binary.trim(), home: entry.home.trim() }
    const model = change.defaultModel?.trim()
    const defaultModels = model && model !== 'default' ? { ...current.defaultModels, [instance.id]: model } : current.defaultModels
    return { ...current, defaultModels, instances: [...(current.instances ?? []), instance], active: instance.id }
  }
  if ('provider' in change) {
    if (!ids.includes(change.provider) || providerKind(current, change.provider) === 'api') throw new Error('Unknown CLI provider.')
    const defaultModels = { ...current.defaultModels }
    const model = change.defaultModel.trim()
    if (model && model !== 'default') defaultModels[change.provider] = model
    else delete defaultModels[change.provider]
    return { ...current, defaultModels }
  }
  if ('enabled' in change) return { ...current, enabled: change.enabled, disabled: change.enabled ? disabled.filter((id) => id !== current.active) : disabled }
  if ('toggle' in change || 'remove' in change) {
    const remove = 'remove' in change
    const id = remove ? change.remove : change.toggle
    if (!ids.includes(id) || (remove && ['codex', 'claude'].includes(id))) throw new Error('Unknown API provider.')
    const excluded = disabled.filter((p) => p !== id)
    if (!remove && !change.on) excluded.push(id)
    const providers = remove ? current.providers.filter((p) => p.id !== id) : current.providers
    const available = ids.filter((p) => !(remove && p === id) && !excluded.includes(p))
    const active = available.includes(current.active) ? current.active : available[0]
    const keys = { ...current.keys }
    const names = { ...current.names }
    const defaultModels = { ...current.defaultModels }
    if (remove) { delete keys[id]; delete names[id]; delete defaultModels[id] }
    return { ...current, active: active ?? (remove ? 'claude' : id), enabled: current.enabled && !!active, providers, keys, names, defaultModels, disabled: excluded, instances: remove ? current.instances?.filter((p) => p.id !== id) : current.instances }
  }
  if ('active' in change) {
    if (!ids.includes(change.active) || disabled.includes(change.active)) throw new Error('Enable the provider first.')
    return { ...current, active: change.active }
  }
  if ('rename' in change) {
    if (!ids.includes(change.rename)) throw new Error('Unknown provider.')
    return { ...current, names: { ...current.names, [change.rename]: change.name.trim() } }
  }
  if ('runtime' in change) {
    const runtime = { binary: change.runtime.binary.trim(), home: change.runtime.home.trim() }
    if (!change.id || change.id === 'codex') return { ...current, codex: runtime }
    if (!current.instances?.some((p) => p.id === change.id)) throw new Error('Unknown CLI instance.')
    return { ...current, instances: current.instances.map((p) => p.id === change.id ? { ...p, ...runtime } : p) }
  }
  if ('edit' in change) {
    if (!current.providers.some((p) => p.id === change.edit) || !change.model.trim()) throw new Error('Enter a model ID.')
    const providers = current.providers.map((p) => p.id === change.edit ? { ...p, model: change.model.trim() } : p)
    const keys = change.apiKey === undefined ? current.keys : { ...current.keys, [change.edit]: change.apiKey.trim() }
    return { ...current, providers, keys }
  }
  const id = crypto.randomUUID()
  const { name, model, baseUrl } = change.add
  const url = new URL(baseUrl.trim())
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('Enter an HTTP or HTTPS API base URL without credentials, query or fragment.')
  if (!name.trim() || !model.trim()) throw new Error('Enter a provider name and model.')
  const provider = { id, name: name.trim(), model: model.trim(), baseUrl: url.href.replace(/\/+$/, '') }
  return { ...current, active: id, providers: [...current.providers, provider], keys: { ...current.keys, [id]: change.apiKey.trim() } }
}

export interface ProviderMessage { role: 'system' | 'assistant' | 'user'; content: string }

export const expandHome = (path: string): string => path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path

function codexRuntime(settings: AiSettings) {
  const runtime = runtimeFor(settings, settings.active)
  const paths = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  if (process.platform !== 'win32') paths.push('/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin'))
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: paths.join(delimiter) }
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) delete env[key]
  const npmEntry = process.platform === 'win32'
    ? paths.map((dir) => join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')).find((file) => existsSync(file))
    : undefined
  if (runtime?.home) env.CODEX_HOME = expandHome(runtime.home)
  const binary = runtime?.binary ? expandHome(runtime.binary) : npmEntry ? 'node' : 'codex'
  return { binary, env, prefix: npmEntry && !runtime?.binary ? [npmEntry] : [] }
}

export async function codexStatus(settings: AiSettings): Promise<RuntimeStatus> {
  const { binary, env, prefix } = codexRuntime(settings)
  const run = (args: string[]) => promisify(execFile)(binary, [...prefix, ...args], { env, timeout: 5000, windowsHide: true })
  const version = await run(['--version']).then(({ stdout }) => stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null, () => null)
  if (!version) return { version, status: 'CLI unavailable · install Codex or set its binary path', binary }
  const status = await run(['login', 'status']).then(({ stdout, stderr }) =>
    /chatgpt/i.test(stdout + stderr) ? 'Authenticated · ChatGPT subscription' : 'ChatGPT sign-in required · run codex login',
    () => 'Sign-in unavailable · run codex login')
  return { version, status, binary }
}

export async function codexModels(settings: AiSettings, signal: AbortSignal): Promise<ChatModel[]> {
  const { binary, env, prefix } = codexRuntime(settings)
  return listCodexModels(binary, prefix, env, signal)
}

async function codexReply(settings: AiSettings, messages: ProviderMessage[], signal: AbortSignal, model: string | null): Promise<string> {
  const cwd = mkdtempSync(join(tmpdir(), 'brainspace-codex-'))
  const { binary, env, prefix } = codexRuntime(settings)
  try {
    return await new Promise<string>((resolve, reject) => {
      const args = ['exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only',
        '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'web_search="disabled"', '-c', 'forced_login_method="chatgpt"', ...(model ? ['--model', model] : []), '-']
      const child = execFile(binary, [...prefix, ...args], { cwd, env, signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error || !stdout.trim()) reject(new Error('Codex could not answer. Install the latest Codex CLI, run codex login with ChatGPT, and check your usage limit.'))
        else resolve(stdout.trim())
      })
      child.stdin?.on('error', () => {})
      child.stdin?.end(JSON.stringify(messages))
    })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

async function apiReply(provider: ApiProvider, key: string, messages: ProviderMessage[], signal: AbortSignal): Promise<string> {
  const response = await fetch(provider.baseUrl + '/chat/completions', {
    method: 'POST', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
    body: JSON.stringify({ model: provider.model, messages, stream: false })
  })
  if (!response.ok) throw new Error(provider.name + ' returned HTTP ' + response.status + '. Check the endpoint, model and API key.')
  const data = await response.json() as { choices?: { message?: { content?: string } }[] }
  const answer = data.choices?.[0]?.message?.content
  if (typeof answer !== 'string' || !answer.trim()) throw new Error(provider.name + ' returned an empty answer.')
  return answer
}

export function providerReply(settings: StoredAi, messages: ProviderMessage[], signal: AbortSignal, model: string | null = null): Promise<string> {
  if (!settings.enabled) throw new Error('AI is switched off.')
  if (providerKind(settings) === 'codex') return codexReply(settings, messages, signal, model ?? defaultModelFor(settings))
  const provider = settings.providers.find((p) => p.id === settings.active)
  if (!provider) throw new Error('Choose an AI provider in Settings.')
  return apiReply(provider, settings.keys[provider.id], messages, signal)
}
