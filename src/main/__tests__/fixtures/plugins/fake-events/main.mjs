// A plug-in that logs the events of the app it is told. As "fake-events" it also edits every card that was added by
// someone else, to show that a plug-in is not told about what its own calls cause.
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from './backend.mjs'

const data = process.env.BRAINSPACE_PLUGIN_DATA
mkdirSync(data, { recursive: true })
const log = (line) => appendFileSync(join(data, 'events.log'), line + '\n')
const edits = process.env.BRAINSPACE_PLUGIN_ID === 'fake-events'

const backend = serve({
  'cards.changed': async (e) => {
    log(`cards ${e.kind} ${e.cardIds.join(',')} ${e.deckId ?? '-'} ${e.source ?? '-'}`)
    if (edits && e.kind === 'added' && !e.source) await backend.host('invoke', 'cards:update', e.cardIds[0], { deckId: e.deckId, front: 'Edited by a plug-in', back: 'Answer', tags: '' })
  },
  'decks.changed': (e) => log(`decks ${e.kind} ${e.deckId} ${e.source ?? '-'}`),
  'app.ready': (e) => log(`ready ${e.reason}`),
  'deck.opened': (e) => log(`opened ${e.deckId}`),
  'folder.opened': (e) => log(`folder ${e.path} ${e.space}`),
  'study.ended': (e) => log(`ended ${e.deckId} ${e.deckIds.join(',')} ${e.answered}`)
})
