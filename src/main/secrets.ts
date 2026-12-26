import { MacKeychain, securityTool } from './macKeychain'

// The system's keychain (macOS Keychain, Windows Credential Manager, the Secret Service on Linux) through
// Bun.secrets. Tests run in Node, where there is none: callers get null and keep their secrets elsewhere.

export interface SecretStore {
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<void>
}

interface BunSecrets {
  get(options: { service: string; name: string }): Promise<string | null>
  set(options: { service: string; name: string; value: string }): Promise<void>
  delete(options: { service: string; name: string }): Promise<boolean>
}

const SERVICE = 'BrainSpace sync'
/**
 * How long a call may take. A locked keychain asks the user to unlock it; where nobody answers (no prompt can be
 * shown), libsecret waits for ever, and so would the sync and quitting the app.
 */
export const KEYCHAIN_TIMEOUT_MS = 60_000

/** Rejects when `promise` has not settled within `ms`. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The keychain did not answer.')), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

export function systemSecrets(service = SERVICE): SecretStore | null {
  const secrets = (globalThis as { Bun?: { secrets?: BunSecrets } }).Bun?.secrets
  if (!secrets) return null
  const store: SecretStore = {
    get: (name) => within(secrets.get({ service, name }), KEYCHAIN_TIMEOUT_MS),
    set: (name, value) => within(secrets.set({ service, name, value }), KEYCHAIN_TIMEOUT_MS),
    delete: async (name) => {
      await within(secrets.delete({ service, name }), KEYCHAIN_TIMEOUT_MS)
    }
  }
  return process.platform === 'darwin' ? new MacKeychain(service, store, securityTool(KEYCHAIN_TIMEOUT_MS)) : store
}

/** A keychain in memory, for tests. */
export class MemorySecrets implements SecretStore {
  readonly values = new Map<string, string>()

  get(name: string): Promise<string | null> {
    return Promise.resolve(this.values.get(name) ?? null)
  }

  set(name: string, value: string): Promise<void> {
    this.values.set(name, value)
    return Promise.resolve()
  }

  delete(name: string): Promise<void> {
    this.values.delete(name)
    return Promise.resolve()
  }
}
