export interface QuitEvent {
  response?: { allow: boolean }
}

/**
 * Holds the app's first quit until `shutDown` has finished, then quits again, so the database is closed only after
 * sync has written its last changes (#203). A shutdown that hangs, a sync on a slow server for example, gives up
 * after `limitMs`.
 */
export function quitAfterShutdown(shutDown: () => Promise<void>, quit: () => void, limitMs = 10_000): (event: QuitEvent) => void {
  let state: 'running' | 'stopping' | 'stopped' = 'running'
  return (event) => {
    if (state === 'stopped') return
    event.response = { allow: false }
    if (state === 'stopping') return
    state = 'stopping'
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>((resolve) => (timer = setTimeout(resolve, limitMs)))
    void Promise.race([shutDown().catch((e: unknown) => console.error('Shutting down failed', e)), limit]).then(() => {
      clearTimeout(timer)
      state = 'stopped'
      quit()
    })
  }
}
