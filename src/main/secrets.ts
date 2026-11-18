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

export function systemSecrets(): SecretStore | null {
  const secrets = (globalThis as { Bun?: { secrets?: BunSecrets } }).Bun?.secrets
  if (!secrets) return null
  return {
    get: (name) => secrets.get({ service: SERVICE, name }),
    set: (name, value) => secrets.set({ service: SERVICE, name, value }),
    delete: async (name) => {
      await secrets.delete({ service: SERVICE, name })
    }
  }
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
