/** The tools BrainSpace's MCP server offers; the Settings page lists them too. */
export const MCP_TOOLS = [
  { name: 'list_decks', description: 'All decks as a tree, with what is due today and the share of cards that are well known (21 days or more between reviews; suspended cards are left out).' },
  { name: 'create_deck', description: 'Create a deck, with a description and icon if you like. To put it in a folder or space right away, use create_deck_in_folder.' },
  { name: 'get_deck', description: "A deck's details: description, icon, background image, study options and subdecks." },
  { name: 'update_deck', description: 'Change a deck: name, place in the tree, description, icon, background image and study options.' },
  { name: 'delete_deck', description: 'Delete a deck with its subdecks and cards; can be undone with undo_change.' },
  { name: 'list_cards', description: 'All cards of a deck (with subdecks) or of all decks, page by page, with the total.' },
  { name: 'search_cards', description: 'Find cards by text or tag, in one deck (with subdecks) or all; add is:bookmarked to find only bookmarked cards.' },
  { name: 'add_cards', description: 'Add cards to a deck, creating it if needed, with variants such as multiple choice or cloze; duplicates are skipped.' },
  { name: 'add_image', description: 'Store an image (from a web address, a file on this Mac, or base64) to show on cards.' },
  { name: 'update_card', description: "Change a card's front, back, tags, deck or variants (multiple choice, true/false, matching, cloze, ordering, typed answer)." },
  { name: 'update_cards', description: 'Change many cards at once (up to 200): each saved if it is fine, the others listed with why; undo with undo_change.' },
  { name: 'get_card', description: 'One card by its id: front, back, tags, card types and study state.' },
  { name: 'similar_cards', description: 'The cards most like a card or a text, by their words, in one deck or all: related cards across decks.' },
  { name: 'find_duplicates', description: 'Pairs of cards that say almost the same, in one deck or all, to merge or delete.' },
  { name: 'tag_cards', description: 'Add or remove tags on many cards, keeping their other tags; undo with undo_change.' },
  { name: 'problem_cards', description: 'The cards forgotten most often (lapses, leeches) in one deck or all, to rewrite the weak ones.' },
  { name: 'card_history', description: "A card's answers over time (again, hard, good, easy)." },
  { name: 'suspend_cards', description: 'Suspend cards, or unsuspend them.' },
  { name: 'bookmark_cards', description: 'Bookmark cards to come back to, or remove the bookmark; find them with search_cards and the term is:bookmarked.' },
  { name: 'move_cards', description: 'Move cards to another deck; can be undone with undo_change.' },
  { name: 'delete_cards', description: 'Delete cards; can be undone with undo_change.' },
  { name: 'undo_change', description: 'Undo deleting a deck or cards, moving, suspending or bookmarking cards, by the token it returned.' },
  { name: 'get_stats', description: 'Card counts, retention, reviews and streaks of a deck or all decks.' },
  { name: 'study_next', description: 'The next card to study in a deck, how the app shows it (its card type), and the intervals of the four answers.' },
  { name: 'answer_card', description: 'Answer a card while studying: 1 Again, 2 Hard, 3 Good, 4 Easy.' },
  { name: 'list_spaces', description: 'The spaces (folders made into pages) with color, pattern and favorite mark.' },
  { name: 'get_space', description: 'A space in full: its groups and every widget, and what its folder holds that no widget shows yet.' },
  { name: 'create_space', description: 'Make a folder a space, with a first page of its content or an empty one.' },
  { name: 'update_space', description: "Change a space's color, pattern or favorite mark." },
  { name: 'delete_space', description: 'Turn a space back into a plain folder; its content stays.' },
  { name: 'add_space_group', description: 'Add a group with a heading to a space.' },
  { name: 'update_space_group', description: 'Rename, fold or move a group of a space.' },
  { name: 'delete_space_group', description: 'Remove a group and its widgets from a space.' },
  { name: 'add_space_module', description: 'Put a deck, folder, note, file, text, image, to-do list, statistics, bookmarked cards, calendar, exam countdown or plug-in widget in a space.' },
  { name: 'update_space_module', description: "Change a widget's width, fold, content or place." },
  { name: 'remove_space_module', description: 'Take a widget off a space; what it shows stays.' },
  { name: 'show_unsorted_in_space', description: 'Add widgets for everything in the folder that no widget shows yet.' },
  { name: 'list_notes', description: 'The folders, notes and filed decks as a tree.' },
  { name: 'list_files', description: 'The files of a folder that are not notes, with their size.' },
  { name: 'read_note', description: "A note's text." },
  { name: 'write_note', description: "Replace a note's text." },
  { name: 'create_note', description: 'Create a note in a folder.' },
  { name: 'create_folder', description: 'Create a folder.' },
  { name: 'create_items', description: 'Create many folders and notes at once, with texts, and show them in a space.' },
  { name: 'rename_item', description: 'Rename a note or folder; spaces and links follow.' },
  { name: 'move_item', description: 'Move a note or folder; spaces and links follow.' },
  { name: 'delete_item', description: 'Move a note, file or folder to the Trash, with its space.' },
  { name: 'get_space_defaults', description: 'What new spaces start with.' },
  { name: 'update_space_defaults', description: 'Change what new spaces start with.' },
  { name: 'add_files_to_folder', description: 'Copy files from this computer into a folder, and show them in its space.' },
  { name: 'file_deck', description: 'File a deck in a folder, or take it out.' },
  { name: 'get_space_stats', description: 'The numbers of the decks of a folder, a space or a group of it.' },
  { name: 'study_next_in_space', description: 'The next card to study across the decks of a folder, a space or a group of it.' },
  { name: 'forget_in_space', description: 'Forget & relearn the decks of a folder, a space or a group of it; can be undone.' },
  { name: 'forget_decks', description: 'Forget & relearn these decks; can be undone.' },
  { name: 'undo_space_change', description: 'Take back a change of spaces by its undo token.' },
  { name: 'list_calendar_events', description: 'The lectures, exams, deadlines, study blocks and other events of a date range, also of one space.' },
  { name: 'add_calendar_event', description: 'Add a lecture, exam, deadline, study block or other event to the calendar.' },
  { name: 'update_calendar_event', description: 'Change a calendar event.' },
  { name: 'delete_calendar_event', description: 'Delete a calendar event, or one day of a weekly series.' },
  { name: 'undo_calendar_change', description: 'Take back a change of the calendar by its undo token.' },
  { name: 'move_space_module', description: 'Move or copy a widget to another space.' },
  { name: 'list_plugin_blocks', description: 'The plug-in widgets that can be put in a space.' },
  { name: 'export_csv', description: 'The cards of a deck or of all decks as CSV, or written to a .csv file.' },
  { name: 'import_csv', description: 'Import cards from CSV text into a deck.' },
  { name: 'export_deck_file', description: 'Save a deck as a deck file (.bsdeck) to share it.' },
  { name: 'import_deck_file', description: 'Import a deck file (.bsdeck) from this computer.' },
  { name: 'import_anki', description: 'Import an Anki package (.apkg, .colpkg) from this computer.' },
  { name: 'backup_database', description: 'Save a copy of the database as a .db file.' },
  { name: 'get_sync_status', description: 'Whether syncing is set up, its state and last result.' },
  { name: 'sync_now', description: 'Sync now.' },
  { name: 'list_plugins', description: 'The installed plug-ins and whether they are on.' },
  { name: 'set_plugin_enabled', description: 'Switch a plug-in on or off.' },
  { name: 'forget_cards', description: 'Forget & relearn single cards; can be undone.' },
  { name: 'reschedule_card', description: 'Move the day a studied card is due.' },
  { name: 'list_tags', description: 'All tags with how many cards have each.' },
  { name: 'card_topics', description: 'The topics of the card graph of a deck or all decks, with words and example cards.' },
  { name: 'get_card_type_settings', description: "The learner's card type settings." },
  { name: 'update_card_type_settings', description: 'Change the card type settings.' },
  { name: 'get_fsrs_status', description: 'Whether scheduling is fitted to the learner, and the last fit.' },
  { name: 'get_current_view', description: 'Where the user is in the app: a deck, a folder, a space, a note.' },
  { name: 'search_notes', description: 'Find notes by name or by a line in them.' },
  { name: 'create_deck_in_folder', description: 'Create a deck and file it in a folder.' }
] as const

/** The settings key of the MCP server's configuration, its token included. */
export const MCP_SETTING = 'mcp'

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
