/** The tools BrainSpace's MCP server offers; the Settings page lists them too. */
export const MCP_TOOLS = [
  { name: 'list_decks', description: 'All decks as a tree, with what is due today and how much is learned.' },
  { name: 'create_deck', description: 'Create a deck; "Semester 1::Math" creates both levels.' },
  { name: 'delete_deck', description: 'Delete a deck with its subdecks and cards; can be undone with undo_change.' },
  { name: 'list_cards', description: 'All cards of a deck (with subdecks) or of all decks, page by page, with the total.' },
  { name: 'search_cards', description: 'Find cards by text or tag, in one deck (with subdecks) or all.' },
  { name: 'add_cards', description: 'Add cards to a deck, creating it if needed; duplicates are skipped.' },
  { name: 'update_card', description: "Change a card's front, back, tags or deck." },
  { name: 'suspend_cards', description: 'Suspend cards, or unsuspend them.' },
  { name: 'delete_cards', description: 'Delete cards; can be undone with undo_change.' },
  { name: 'undo_change', description: 'Undo deleting a deck or cards, or suspending, by the token it returned.' },
  { name: 'get_stats', description: 'Card counts, retention, reviews and streaks of a deck or all decks.' },
  { name: 'study_next', description: 'The next card to study in a deck, with the intervals of the four answers.' },
  { name: 'answer_card', description: 'Answer a card while studying: 1 Again, 2 Hard, 3 Good, 4 Easy.' }
] as const

export type McpToolName = (typeof MCP_TOOLS)[number]['name']

export interface McpConfig {
  enabled: boolean
  port: number
  /** Clients send it as `Authorization: Bearer <token>`. */
  token: string
}

export interface McpStatus extends McpConfig {
  running: boolean
  /** The endpoint, e.g. http://127.0.0.1:3917/mcp */
  url: string
  error: string | null
}
