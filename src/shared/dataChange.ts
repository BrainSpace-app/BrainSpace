export interface DataChange {
  cards: boolean
  settings: boolean
  tree: boolean
  written: string[]
}

export const EVERYTHING: DataChange = { cards: true, settings: true, tree: true, written: [] }
