/**
 * The deck file the window has opened and may import once. Two imports of it must not overlap (#208): the second
 * one would meet the first one's decks and undo its own changes in the middle of the first import.
 */
export class DeckFileSession<File> {
  private opened: { token: number; file: File } | null = null
  private lastToken = 0
  private importing = false

  open(file: File): number {
    this.opened = { token: ++this.lastToken, file }
    return this.opened.token
  }

  async import<Result>(token: number, run: (file: File) => Promise<Result>): Promise<Result> {
    if (this.importing) throw new Error('A deck file is being imported already')
    const opened = this.opened
    if (!opened || opened.token !== token) throw new Error('Open the deck file again to import it')
    this.opened = null
    this.importing = true
    try {
      return await run(opened.file)
    } catch (error) {
      this.opened ??= opened
      throw error
    } finally {
      this.importing = false
    }
  }
}
