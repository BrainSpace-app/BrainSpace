import { randomUUID } from 'node:crypto'
import type { PluginQuestion } from '../shared/plugins'

export const QUESTION_TIMEOUT = 120_000

const START_CHARS = 30
const END_CHARS = 29

const oneLine = (text: string): string => text.replace(/[\s\p{C}]+/gu, ' ').trim()

export function shortened(text: string): string {
  const characters = [...oneLine(text)]
  if (characters.length <= START_CHARS + 1 + END_CHARS) return characters.join('')
  return `${characters.slice(0, START_CHARS).join('')}…${characters.slice(-END_CHARS).join('')}`
}

export const quoted = (text: string): string => `“${shortened(text).replace(/[“”„"]/g, "'")}”`

interface OpenQuestion {
  pluginId: string
  question: PluginQuestion
  finish: (allowed: boolean) => void
}

export class PluginQuestions {
  private open: OpenQuestion[] = []

  constructor(
    private readonly show: (question: PluginQuestion | null) => boolean,
    private readonly timeout = QUESTION_TIMEOUT
  ) {}

  current(): PluginQuestion | null {
    return this.open[0]?.question ?? null
  }

  ask(pluginId: string, question: Omit<PluginQuestion, 'id'>, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    return new Promise((resolve) => {
      const id = randomUUID()
      const deny = (): void => this.close((open) => open.question.id === id, false)
      const timer = setTimeout(deny, this.timeout)
      signal.addEventListener('abort', deny, { once: true })
      const finish = (allowed: boolean): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', deny)
        resolve(allowed)
      }
      this.open.push({ pluginId, question: { id, ...question }, finish })
      if (this.open.length === 1) this.showCurrent()
    })
  }

  answer(id: string, allowed: boolean): void {
    if (this.current()?.id === id) this.close((open) => open.question.id === id, allowed)
  }

  denyPlugin(pluginId: string): void {
    this.close((open) => open.pluginId === pluginId, false)
  }

  denyAll(): void {
    this.close(() => true, false)
  }

  private close(matches: (open: OpenQuestion) => boolean, allowed: boolean): void {
    const before = this.current()
    const closing = this.open.filter(matches)
    this.open = this.open.filter((open) => !matches(open))
    for (const open of closing) open.finish(allowed)
    if (this.current() !== before) this.showCurrent()
  }

  private showCurrent(): void {
    if (!this.show(this.current()) && this.open.length > 0) this.denyAll()
  }
}
