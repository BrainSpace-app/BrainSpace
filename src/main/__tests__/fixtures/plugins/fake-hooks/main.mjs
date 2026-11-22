// A working plug-in for the tests of the plug-in manager: it logs what happens in studying, moves each due date by a
// minute, imports and exports a "front|back" line format, offers an MCP tool, and takes uploads. Needs backend.mjs
// (src/shared/pluginBackend.ts, which the tests transpile next to it).
import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from './backend.mjs'

const data = process.env.BRAINSPACE_PLUGIN_DATA
const files = join(data, 'files')
mkdirSync(files, { recursive: true })
const log = (line) => appendFileSync(join(data, 'events.log'), line + '\n')

const backend = serve({
  'study.beforeAnswer': (e) => log(`before ${e.cardId} ${e.rating}`),
  'study.afterAnswer': (e) => log(`after ${e.cardId} ${e.rating}`),
  'study.outcome': (outcome) => ({ ...outcome, due: outcome.due + 60_000 }),
  'import.format': (format, fileName, base64) => ({
    deck: 'Imported::Lines',
    cards: Buffer.from(base64, 'base64').toString('utf8').split('\n').filter(Boolean).map((line) => {
      const [front, back] = line.split('|')
      return { front, back }
    })
  }),
  'export.format': (format, cards) => ({ content: cards.map((c) => `${c.front}|${c.back}`).join('\n') }),
  'mcp.tool': (tool, args) => {
    if (tool !== 'echo') throw new Error(`No tool ${tool}`)
    return Array.from({ length: args.times ?? 1 }, () => args.text).join(' ')
  },
  upload: (base64) => {
    const name = `upload-${readdirSync(files).length + 1}.txt`
    writeFileSync(join(files, name), Buffer.from(base64, 'base64'))
    return { name }
  },
  removeUpload: (name) => rmSync(join(files, name), { force: true }),
  decks: async () => {
    const decks = await backend.host('invoke', 'decks:list')
    backend.emit('decks', { count: decks.length })
    return decks.length
  },
  forbidden: () => backend.host('invoke', 'data:backup')
})
