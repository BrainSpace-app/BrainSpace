import type { DataChange } from '../shared/dataChange'
import type { LibraryHost } from './library'

const nothing = (): DataChange => ({ cards: false, settings: false, tree: false, written: [] })

export class ChangeLog {
  private change = nothing()

  noteCards(): void {
    this.change.cards = true
  }

  take(): DataChange | null {
    const { change } = this
    this.change = nothing()
    return change.cards || change.settings || change.tree || change.written.length ? change : null
  }

  watching(host: LibraryHost): LibraryHost {
    const tree = (): void => void (this.change.tree = true)
    const settings = (): void => void (this.change.settings = true)
    const wrote = (path: string): void => {
      if (!this.change.written.includes(path)) this.change.written.push(path)
    }
    const watched: Partial<LibraryHost> = {
      makeFolder: (path) => {
        tree()
        return host.makeFolder(path)
      },
      write: (path, data, replaces) => {
        const item = host.write(path, data, replaces)
        if (item) wrote(path)
        if (item && !replaces) tree()
        return item
      },
      move: (from, to) => {
        tree()
        host.move(from, to)
      },
      relocate: (from, to) => {
        tree()
        settings()
        host.relocate(from, to)
      },
      trash: (path) => {
        tree()
        return host.trash(path)
      },
      setSetting: (key, value) => {
        settings()
        host.setSetting(key, value)
      },
      setAnnotations: (path, annotations) => {
        wrote(path)
        host.setAnnotations(path, annotations)
      }
    }
    return Object.assign(Object.create(host) as LibraryHost, watched)
  }
}
