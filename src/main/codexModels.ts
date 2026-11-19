import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { ChatModel } from '../shared/chat'

interface ModelPage {
  data: { model: string; displayName: string; hidden?: boolean }[]
  nextCursor?: string | null
}

export function listCodexModels(binary: string, prefix: string[], env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<ChatModel[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [...prefix, 'app-server', '--listen', 'stdio://'], {
      env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])
    })
    const lines = createInterface({ input: child.stdout })
    const models = new Map<string, ChatModel>()
    const cursors = new Set<string>()
    let id = 0
    const send = (method: string, params: unknown) => child.stdin.write(JSON.stringify({ id: ++id, method, params }) + '\n')
    const fail = () => {
      reject(new Error('Could not fetch models from Codex. Check the provider sign-in and reopen the model picker to retry.'))
      child.kill()
    }
    child.once('error', fail)
    child.once('close', fail)
    child.stdin.once('error', fail)
    lines.on('line', (line) => {
      try {
        const response = JSON.parse(line) as { id?: number; error?: unknown; result?: ModelPage }
        if (response.id !== id) return
        if (response.error || !response.result) return fail()
        if (id === 1) {
          child.stdin.write('{"method":"initialized"}\n')
          send('model/list', {})
          return
        }
        for (const item of response.result.data) {
          if (!item.hidden && item.model) models.set(item.model, { value: item.model, displayName: item.displayName || item.model })
        }
        const cursor = response.result.nextCursor
        if (cursor) {
          if (cursors.has(cursor)) return fail()
          cursors.add(cursor)
          send('model/list', { cursor })
          return
        }
        resolve([...models.values()])
        lines.close()
        child.stdin.end()
        child.kill()
      } catch { fail() }
    })
    send('initialize', { clientInfo: { name: 'brainspace', title: 'BrainSpace', version: '1.0' } })
  })
}
