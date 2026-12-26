import { readFileSync, writeSync } from 'node:fs'
import { basename } from 'node:path'
import { createInterface } from 'node:readline'
import { isMainThread, Worker, workerData } from 'node:worker_threads'
import variant from '@jitl/quickjs-singlefile-mjs-release-sync'
import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSContext, type QuickJSHandle } from 'quickjs-emscripten-core'

const MEMORY_MB = 64
const PAGES_PER_MB = 16
const STACK_BYTES = 256 * 1024
const TURN_SECONDS = 2
const OUTPUT_MB = 16
const OUTPUT_LINES = 10_000
const MAX_TIMERS = 1000
const MAX_DELAY_MS = 2 ** 31 - 1
const MAX_REASON = 2000

const READLINE_MODULES = ['node:readline', 'readline']
const READLINE_SOURCE = `
export const createInterface = ({ input }) => ({
  on(event, listener) {
    if (event === 'line') input.on('line', listener)
    return this
  }
})
export default { createInterface }`

const GUEST_SETUP = `((write, log, listen, schedule, cancel) => {
  const listeners = []
  const timers = new Map()
  let lastTimer = 0
  const describe = (value) => {
    if (typeof value === 'string') return value
    if (value instanceof Error) return value + '\\n' + value.stack
    try {
      return JSON.stringify(value) ?? String(value)
    } catch {
      return String(value)
    }
  }
  const print = (...values) => log(values.map(describe).join(' '))
  globalThis.console = { log: print, info: print, warn: print, error: print, debug: print }
  globalThis.process = {
    stdin: {
      on(event, listener) {
        if (event === 'line') {
          listeners.push(listener)
          listen()
        }
        return this
      }
    },
    stdout: {
      write(text) {
        write(String(text))
        return true
      }
    }
  }
  globalThis.setTimeout = (callback, delay, ...args) => {
    const id = ++lastTimer
    schedule(id, Number(delay) || 0)
    timers.set(id, () => callback(...args))
    return id
  }
  globalThis.clearTimeout = (id) => {
    if (timers.delete(id)) cancel(id)
  }
  return {
    receive: (line) => listeners.forEach((listener) => listener(line)),
    fire: (id) => {
      const run = timers.get(id)
      timers.delete(id)
      run()
    }
  }
})`

function endProcess(reason: string): never {
  writeSync(2, `${reason.replace(/\s*\n\s*/g, ' ').slice(0, MAX_REASON)}\n`)
  process.exit(1)
}

function endLongTurns(turns: Int32Array): void {
  const running = (turn: number): boolean => turn % 2 !== 0
  for (;;) {
    const turn = Atomics.load(turns, 0)
    if (Atomics.wait(turns, 0, turn, running(turn) ? TURN_SECONDS * 1000 : Infinity) !== 'timed-out') continue
    writeSync(2, `Its script worked for more than ${TURN_SECONDS} seconds without a pause\n`)
    process.kill(process.pid, 'SIGKILL')
  }
}

function fixedMemory(): WebAssembly.Memory {
  const pages = MEMORY_MB * PAGES_PER_MB
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages })
  memory.grow = () => endProcess(`Its script used more than ${MEMORY_MB} MB of memory`)
  return memory
}

function outputLimit(): (text: string) => boolean {
  let second = 0
  let characters = 0
  let lines = 0
  return (text) => {
    const now = Math.floor(performance.now() / 1000)
    if (now !== second) [second, characters, lines] = [now, 0, 0]
    let added = 0
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) added++
    if (characters + text.length > OUTPUT_MB * 1024 * 1024 || lines + added > OUTPUT_LINES) return false
    characters += text.length
    lines += added
    return true
  }
}

function describeError(context: QuickJSContext, handle: QuickJSHandle): string {
  const error = context.dump(handle) as { name?: unknown; message?: unknown; stack?: unknown } | null
  if (typeof error !== 'object' || error === null) return String(error)
  const place = typeof error.stack === 'string' ? error.stack.trim().split('\n')[0] : ''
  return `${String(error.name)}: ${String(error.message)} ${place}`
}

async function runInSandbox(file: string): Promise<void> {
  const turns = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  const watchdog = new Worker(new URL(import.meta.url), { workerData: turns })
  watchdog.on('error', (error) => endProcess(`The sandbox could not watch the script: ${String(error)}`))
  watchdog.unref()
  const nextTurn = (): void => {
    Atomics.add(turns, 0, 1)
    Atomics.notify(turns, 0)
  }

  const quickjs = await newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmMemory: fixedMemory() }))
  const runtime = quickjs.newRuntime()
  runtime.setMaxStackSize(STACK_BYTES)
  runtime.setModuleLoader(
    (name) =>
      READLINE_MODULES.includes(name)
        ? READLINE_SOURCE
        : { error: new Error(`The plug-in’s script cannot import “${name}”: it runs in a sandbox. It needs the permission “files”, “network” or “programs” in plugin.json for that`) },
    (_from, name) => name
  )
  const context = runtime.newContext()

  const inTurn = (run: () => ReturnType<QuickJSContext['evalCode']>): void => {
    nextTurn()
    try {
      const result = run()
      if (result.error) endProcess(describeError(context, result.error))
      result.value.dispose()
      const jobs = runtime.executePendingJobs()
      if (jobs.error) endProcess(describeError(context, jobs.error))
    } catch (error) {
      endProcess(`The sandbox failed: ${String(error)}`)
    }
    nextTurn()
  }

  const mayWrite = outputLimit()
  const mayLog = outputLimit()
  const timers = new Map<number, NodeJS.Timeout>()
  let listening = false
  const appFunctions: Record<string, (...args: QuickJSHandle[]) => void> = {
    write: (text) => {
      const line = context.getString(text)
      if (!line.endsWith('\n')) throw new Error('A script in the sandbox can write only whole lines')
      if (!mayWrite(line)) endProcess(`Its script sent the app more than ${OUTPUT_MB} MB or ${OUTPUT_LINES.toLocaleString('en')} messages within a second`)
      process.stdout.write(line)
    },
    log: (text) => {
      const line = `${context.getString(text)}\n`
      if (mayLog(line)) process.stderr.write(line)
    },
    listen: () => {
      if (listening) return
      listening = true
      createInterface({ input: process.stdin })
        .on('line', (line) => inTurn(() => context.newString(line).consume((text) => context.callFunction(receive, context.undefined, text))))
        .on('close', () => process.exit(0))
    },
    schedule: (id, delay) => {
      if (timers.size >= MAX_TIMERS) throw new Error(`A script in the sandbox can have at most ${MAX_TIMERS.toLocaleString('en')} timers`)
      const timer = context.getNumber(id)
      const start = (): void => {
        timers.delete(timer)
        inTurn(() => context.newNumber(timer).consume((number) => context.callFunction(fire, context.undefined, number)))
      }
      timers.set(timer, setTimeout(start, Math.min(context.getNumber(delay), MAX_DELAY_MS)))
    },
    cancel: (id) => {
      const timer = context.getNumber(id)
      clearTimeout(timers.get(timer))
      timers.delete(timer)
    }
  }

  const setup = context.unwrapResult(context.evalCode(GUEST_SETUP))
  const handles = Object.entries(appFunctions).map(([name, run]) => context.newFunction(name, run))
  const guest = context.unwrapResult(context.callFunction(setup, context.undefined, handles))
  const receive = context.getProp(guest, 'receive')
  const fire = context.getProp(guest, 'fire')

  inTurn(() => {
    const loaded = context.evalCode(readFileSync(file, 'utf8'), basename(file), { type: 'module' })
    if (loaded.error) return loaded
    void context.resolvePromise(loaded.value).then(({ error }) => {
      if (error) inTurn(() => endProcess(describeError(context, error)))
    })
    return loaded
  })
}

if (isMainThread) await runInSandbox(process.argv[2])
else endLongTurns(workerData as Int32Array)
