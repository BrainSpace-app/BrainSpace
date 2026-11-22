import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clampRating, DialogController, findSpeechHelper, type DialogDeps } from './controller'

interface Chat {
  model: string
  messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[] }[]
  [key: string]: unknown
}

let dir: string
let settings: Record<string, unknown>
let cards: Record<number, { id: number; front: string; back: string }>
const decks = [
  { id: 1, parentId: null },
  { id: 2, parentId: 1 },
  { id: 3, parentId: 2 }
]
let requests: { url: string; body: Chat }[]
let replies: Response[]

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })
const completion = (content: unknown): Response => json({ choices: [{ message: { content: JSON.stringify(content) } }] })

function controller(extra: { platform?: string; speechHelper?: string | null } = {}): DialogController {
  return new DialogController({
    host: ((name: string, ...args: unknown[]) => {
      if (name === 'settings.all') return Promise.resolve(structuredClone(settings))
      if (name === 'settings.set') {
        const [key, value] = args as [string, unknown]
        if (value === null) delete settings[key]
        else settings[key] = value
        return Promise.resolve(null)
      }
      if (name === 'paths') return Promise.resolve({ data: dir, media: join(dir, 'media') })
      if (name === 'invoke' && args[0] === 'decks:list') return Promise.resolve(decks)
      if (name === 'invoke' && args[0] === 'cards:get') return Promise.resolve(cards[args[1] as number])
      return Promise.reject(new Error(`unexpected host call ${name}`))
    }) as DialogDeps['host'],
    emit: () => {},
    fetch: ((url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(init.body as string) as Chat })
      return Promise.resolve(replies.shift() ?? completion({}))
    }) as unknown as typeof fetch,
    platform: extra.platform ?? 'darwin',
    speechHelper: extra.speechHelper === undefined ? '/helper' : extra.speechHelper
  })
}

const userContent = (r: { body: Chat }): string => {
  const content = r.body.messages[1].content
  return typeof content === 'string' ? content : content.find((p) => p.type === 'text')!.text!
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-dialog-'))
  mkdirSync(join(dir, 'media'))
  settings = { _openaiKey: 'sk-test1234' }
  cards = { 7: { id: 7, front: '<p>Capital of <b>France</b>?</p>', back: 'Paris' } }
  requests = []
  replies = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('status and settings', () => {
  it('reports the key by its last four characters only', async () => {
    const status = await controller().status()
    expect(status).toMatchObject({ hasKey: true, keyEnd: '1234', model: 'gpt-5.4-nano', engine: 'openai', speechAvailable: true })
    expect(JSON.stringify(status)).not.toContain('sk-test')
  })

  it('needs macOS and the helper for speech recognition', async () => {
    expect((await controller({ platform: 'linux' }).status()).speechAvailable).toBe(false)
    expect((await controller({ speechHelper: null }).status()).speechAvailable).toBe(false)
  })

  it('keeps the key under a private name and the config under "config"', async () => {
    settings = {}
    const dialog = controller()
    expect((await dialog.setKey('  sk-new-5678 ')).keyEnd).toBe('5678')
    expect(settings._openaiKey).toBe('sk-new-5678')
    expect((await dialog.configure({ rate: 1.15, sendImages: true })).rate).toBe(1.15)
    expect(settings.config).toMatchObject({ rate: 1.15, sendImages: true, model: 'gpt-5.4-nano' })
    expect((await dialog.setKey('')).hasKey).toBe(false)
    expect(settings).not.toHaveProperty('_openaiKey')
  })
})

describe('deck languages', () => {
  it('uses the deck, then the nearest parent, then the default', async () => {
    const dialog = controller()
    expect(await dialog.languageFor(3)).toBe('auto')
    await dialog.configure({ language: 'en' })
    expect(await dialog.languageFor(3)).toBe('en')
    await dialog.setDeckLanguage(1, 'de')
    expect(await dialog.languageFor(3)).toBe('de')
    await dialog.setDeckLanguage(2, 'fr')
    expect(await dialog.languageFor(3)).toBe('fr')
    expect(await dialog.languageFor(1)).toBe('de')
    expect(await dialog.deckLanguage(3)).toBeNull()
    await dialog.setDeckLanguage(2, null)
    expect(await dialog.languageFor(3)).toBe('de')
  })
})

describe('question', () => {
  it('words the card with the deck language and the earlier cards', async () => {
    const dialog = controller()
    await dialog.setDeckLanguage(1, 'de')
    replies.push(completion({ question: 'Was ist die Hauptstadt von Frankreich?', language: 'en' }))
    const q = await dialog.question(7, 2, [{ question: 'Vorherige Frage', answer: 'Antwort', feedback: 'Gut', rating: 3 }])
    expect(q).toEqual({ question: 'Was ist die Hauptstadt von Frankreich?', language: 'de' })
    const [request] = requests
    expect(request.url).toBe('https://api.openai.com/v1/chat/completions')
    const text = userContent(request)
    expect(text).toContain('Earlier cards of this session:\n1. Asked: Vorherige Frage')
    expect(text).toContain('Front:\nCapital of France?\n\nBack:\nParis')
    expect(text).toContain('Ask in German')
    expect(request.body.reasoning_effort).toBe('none')
  })

  it('takes the language of the model when the deck follows the card', async () => {
    replies.push(completion({ question: 'Quelle est la capitale ?', language: 'FR-fr' }))
    expect((await controller().question(7, 1)).language).toBe('fr')
    expect(userContent(requests[0])).not.toContain('Ask in')
  })

  it('tries the next setting when the model does not take reasoning_effort', async () => {
    replies.push(json({ error: { message: "Unsupported parameter: 'reasoning_effort'" } }, 400), completion({ question: 'Q?' }))
    await controller().question(7, 1)
    expect(requests.map((r) => r.body.reasoning_effort)).toEqual(['none', 'minimal'])
  })

  it('shows the error of OpenAI, and asks for a key first', async () => {
    replies.push(json({ error: { message: 'Incorrect API key' } }, 401))
    await expect(controller().question(7, 1)).rejects.toThrow('OpenAI: Incorrect API key')
    delete settings._openaiKey
    await expect(controller().question(7, 1)).rejects.toThrow('Add your OpenAI API key')
  })

  it('fails when the model gives no question', async () => {
    replies.push(completion({}))
    await expect(controller().question(7, 1)).rejects.toThrow('no question')
  })
})

describe('images', () => {
  const png = Buffer.from('not really a png')

  beforeEach(() => {
    writeFileSync(join(dir, 'media', 'diagram.png'), png)
    writeFileSync(join(dir, 'media', 'photo.heic'), png)
    writeFileSync(join(dir, 'secret.png'), png)
    cards[7] = { id: 7, front: '<img src="diagram.png"><img src="../secret.png"><img src="photo.heic"><img src="missing.png">', back: '<img src="diagram.png">' }
  })

  const images = (): string[] =>
    (requests[0].body.messages[1].content as { type: string; image_url?: { url: string } }[]).filter((p) => p.type === 'image_url').map((p) => p.image_url!.url)

  it('sends only existing images the model takes, from the media folder', async () => {
    const dialog = controller()
    await dialog.configure({ sendImages: true })
    replies.push(completion({ question: 'Q?' }))
    await dialog.question(7, 1)
    const url = `data:image/png;base64,${png.toString('base64')}`
    expect(images()).toEqual([url, url])
    expect(userContent(requests[0])).toContain("The card's images are attached")
  })

  it('sends no image, and says so, when the setting is off', async () => {
    replies.push(completion({ question: 'Q?' }))
    await controller().question(7, 1)
    expect(typeof requests[0].body.messages[1].content).toBe('string')
    expect(userContent(requests[0])).toContain('you cannot see it')
  })

  it('has no note for a card without images', () => {
    expect(DialogController.imageNote({ id: 1, front: 'a', back: 'b' }, true)).toBe('')
  })
})

describe('grade', () => {
  it.each([
    [3, 3],
    [3.6, 4],
    [9, 4],
    [0, 1],
    [-2, 1],
    ['x', 1],
    [undefined, 1]
  ])('turns the rating %j into %j', async (given, expected) => {
    replies.push(completion({ rating: given, feedback: 'Fine' }))
    expect(await controller().grade(7, 'Q?', 'Paris')).toEqual({ rating: expected, feedback: 'Fine' })
  })

  it('sends the question and the answer, "no answer" for an empty one', async () => {
    replies.push(completion({ rating: 1 }))
    const g = await controller().grade(7, 'Capital?', '  ')
    expect(g).toEqual({ rating: 1, feedback: '' })
    expect(userContent(requests[0])).toContain("Question asked: Capital?\n\nStudent's answer: (no answer)")
  })

  it('clamps', () => {
    expect(clampRating(2)).toBe(2)
    expect(clampRating(NaN)).toBe(1)
  })
})

describe('voice', () => {
  it('returns the MP3 as base64', async () => {
    const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00])
    replies.push(new Response(mp3))
    const dialog = controller()
    await dialog.configure({ openaiVoice: 'marin' })
    expect(await dialog.voice('Hello')).toBe(Buffer.from(mp3).toString('base64'))
    expect(requests[0].body).toMatchObject({ model: 'gpt-4o-mini-tts', voice: 'marin', input: 'Hello', response_format: 'mp3' })
  })
})

describe('speech recognition', () => {
  it('is refused where it is not available', async () => {
    await expect(controller({ platform: 'linux' }).listen('de-DE')).rejects.toThrow('not available')
    await expect(controller({ speechHelper: null }).listen('de-DE')).rejects.toThrow('not available')
  })

  it('finds the helper next to the script, or by environment variable', () => {
    mkdirSync(join(dir, 'native', 'speech'), { recursive: true })
    expect(findSpeechHelper(dir, {})).toBeNull()
    const helper = join(dir, 'native', 'speech', 'brainspace-speech')
    writeFileSync(helper, '')
    expect(findSpeechHelper(dir, {})).toBe(helper)
    const other = join(dir, 'other')
    writeFileSync(other, '')
    expect(findSpeechHelper(dir, { BRAINSPACE_SPEECH_HELPER: other })).toBe(other)
  })
})
