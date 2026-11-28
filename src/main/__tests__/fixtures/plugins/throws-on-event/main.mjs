import { serve } from './backend.mjs'
const fail = () => {
  throw new Error('cannot take this in')
}
serve({ 'cards.changed': fail, 'decks.changed': fail, 'app.ready': fail, 'deck.opened': fail, 'folder.opened': fail, 'study.ended': fail })
