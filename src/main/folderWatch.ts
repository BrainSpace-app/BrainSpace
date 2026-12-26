import { statSync, watch, type FSWatcher } from 'node:fs'

const WATCHES_WHOLE_TREES: ReadonlySet<NodeJS.Platform> = new Set(['darwin', 'win32'])

const isHidden = (path: string): boolean => path.split(/[\\/]/).some((part) => part.startsWith('.'))

function identityOf(folder: string): string | null {
  const stats = statSync(folder, { throwIfNoEntry: false })
  return stats?.isDirectory() ? `${folder}\n${stats.dev}:${stats.ino}` : null
}

export class FolderWatch {
  private changes = 0
  private watched: { identity: string; watcher: FSWatcher } | null = null

  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly startWatching: typeof watch = watch
  ) {}

  version(folder: string): number | null {
    if (!WATCHES_WHOLE_TREES.has(this.platform)) return null
    const identity = identityOf(folder)
    if (this.watched?.identity !== identity) {
      this.stop()
      if (identity !== null) this.start(folder, identity)
    }
    return this.watched && this.changes
  }

  stop(): void {
    this.watched?.watcher.close()
    this.watched = null
    this.changes++
  }

  private start(folder: string, identity: string): void {
    try {
      const watcher = this.startWatching(folder, { recursive: true, persistent: false }, (_event, path) => {
        if (typeof path !== 'string' || !isHidden(path)) this.changes++
      })
      watcher.on('error', () => {
        if (this.watched?.watcher === watcher) this.stop()
      })
      this.watched = { identity, watcher }
    } catch {
      this.watched = null
    }
  }
}
