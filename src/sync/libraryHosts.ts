import { PRIVATE_FOLDER } from '../shared/sharedSpaces'
import { isWithin } from '../shared/notes'
import type { LibraryHost, LibraryItem } from './library'
import { joined, same } from './libraryTree'

export const isPrivateIn = (inside: string): boolean => same(inside.split('/')[0]) === same(PRIVATE_FOLDER)
export const insideOf = (space: string, path: string): string | null => (path === space ? '' : isWithin(path, space) ? path.slice(space.length + 1) : null)

export class SpaceMoved extends Error {
  constructor() {
    super('The folder of the shared space moved.')
  }
}

abstract class AreaHost implements LibraryHost {
  constructor(protected readonly all: LibraryHost) {}

  abstract root(): string
  abstract rootId(): string
  abstract list(): LibraryItem[] | null
  protected abstract outer(path: string): string
  protected abstract ready(): void

  private own(item: LibraryItem | null, path: string): LibraryItem | null {
    return item && { ...item, path }
  }

  withFiles(): boolean {
    return this.all.withFiles()
  }

  signature(): string {
    return this.all.signature()
  }

  item(path: string): LibraryItem | null {
    return this.own(this.all.item(this.outer(path)), path)
  }

  nameWorks(name: string): boolean {
    return this.all.nameWorks(name)
  }

  read(path: string): Uint8Array {
    this.ready()
    return this.all.read(this.outer(path))
  }

  makeFolder(path: string): LibraryItem {
    this.ready()
    return { ...this.all.makeFolder(this.outer(path)), path }
  }

  write(path: string, data: Uint8Array, replaces: LibraryItem | null): LibraryItem | null {
    this.ready()
    return this.own(this.all.write(this.outer(path), data, replaces), path)
  }

  move(from: string, to: string): void {
    this.ready()
    this.all.move(this.outer(from), this.outer(to))
  }

  async trash(path: string): Promise<void> {
    this.ready()
    await this.all.trash(this.outer(path))
  }

  holdsMore(path: string): boolean {
    return this.all.holdsMore(this.outer(path))
  }

  relocate(from: string, to: string): void {
    this.all.relocate(this.outer(from), this.outer(to))
  }

  settings(): Record<string, unknown> {
    return this.all.settings()
  }

  setSetting(key: string, value: unknown): void {
    this.all.setSetting(key, value)
  }

  annotations(): ReturnType<LibraryHost['annotations']> {
    return this.all.annotations()
  }

  setAnnotations(path: string, annotations: Parameters<LibraryHost['setAnnotations']>[1]): void {
    this.all.setAnnotations(this.outer(path), annotations)
  }
}

export class OwnFolder extends AreaHost {
  constructor(
    all: LibraryHost,
    private readonly spaces: () => string[]
  ) {
    super(all)
  }

  root(): string {
    return this.all.root()
  }

  rootId(): string {
    return this.all.rootId()
  }

  private isShared(path: string, spaces: string[]): boolean {
    return spaces.some((space) => {
      const inside = insideOf(space, path)
      return inside !== null && inside !== '' && !isPrivateIn(inside)
    })
  }

  list(): LibraryItem[] | null {
    const spaces = this.spaces()
    return this.all.list()?.filter((item) => !this.isShared(item.path, spaces)) ?? null
  }

  protected outer(path: string): string {
    return path
  }

  protected ready(): void {}
}

export class SpaceFolder extends AreaHost {
  constructor(
    all: LibraryHost,
    private readonly doc: string,
    private readonly fileId: string,
    private readonly place: () => string | null
  ) {
    super(all)
  }

  private folder(): string {
    const place = this.place()
    if (!place) throw new SpaceMoved()
    return place
  }

  isThere(): boolean {
    const place = this.place()
    const item = place ? this.all.item(place) : null
    return item?.kind === 'folder' && (item.fileId === this.fileId || !item.fileId || !this.fileId)
  }

  root(): string {
    return this.doc
  }

  rootId(): string {
    return `${this.doc}\n${this.fileId}`
  }

  list(): LibraryItem[] | null {
    if (!this.isThere()) return null
    const space = this.folder()
    return (this.all.list() ?? []).flatMap((item) => {
      const inside = insideOf(space, item.path)
      return inside && !isPrivateIn(inside) ? [{ ...item, path: inside }] : []
    })
  }

  protected outer(path: string): string {
    return joined(this.folder(), path)
  }

  protected ready(): void {
    if (!this.isThere()) throw new SpaceMoved()
  }
}
