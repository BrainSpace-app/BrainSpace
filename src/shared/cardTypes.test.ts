import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CARD_TYPE_SETTINGS,
  MAX_VARIANTS,
  VARIANT_TYPES,
  checkAnswer,
  cardTypesStatus,
  clozeGaps,
  fromAnkiCloze,
  joinVariants,
  isAskable,
  pluginTypeKey,
  printOrder,
  missedPairs,
  printedAnswer,
  printedVariant,
  listLines,
  pairFromLine,
  compareTyped,
  parseJudgement,
  parseSuggestions,
  parseVariant,
  parseVariants,
  plainText,
  presentationFor,
  readCardTypeSettings,
  shuffled,
  variantSummary,
  type CardTypeSettings,
  type Variant
} from './cardTypes'

const choice: Variant = {
  type: 'choice',
  question: 'Which are organelles?',
  options: [
    { text: 'Mitochondrion', correct: true },
    { text: 'Ribosome', correct: true },
    { text: 'Glucose', correct: false },
    { text: 'Water', correct: false }
  ]
}
const matching: Variant = {
  type: 'matching',
  prompt: 'Match',
  pairs: [
    { left: 'H', right: 'Hydrogen' },
    { left: 'O', right: 'Oxygen' },
    { left: 'C', right: 'Carbon' }
  ]
}
const ordering: Variant = { type: 'ordering', prompt: 'Mitosis', steps: ['Prophase', 'Metaphase', 'Anaphase', 'Telophase'] }
const cloze: Variant = { type: 'cloze', text: 'The {{mitochondrion}} makes {{ATP}}.' }

describe('variants', () => {
  it('has a reversed type without fields, at most once per card', () => {
    expect(parseVariant({ type: 'reversed', extra: 'dropped' })).toEqual({ type: 'reversed' })
    expect(parseVariant({ type: 'back_to_front' })).toEqual({ type: 'reversed' })
    expect(parseVariants([{ type: 'reversed' }, cloze, { type: 'reversed' }])).toEqual([{ type: 'reversed' }, cloze])
    expect(variantSummary({ type: 'reversed' })).toBe('Back → front')
    // studied like the basic card, so it is never printed as a quiz
    expect(printedVariant([{ type: 'reversed' }])).toBeNull()
    expect(() => checkAnswer({ type: 'reversed' }, { type: 'typed', text: 'x' })).toThrow()
  })

  it('turns on a type added after the settings were saved', () => {
    // saved before reversed existed, with matching switched off
    expect(readCardTypeSettings({ enabled: ['choice', 'cloze'] }).enabled).toEqual(['choice', 'cloze', 'reversed'])
    // saved knowing reversed, switched off
    expect(readCardTypeSettings({ enabled: ['choice'], known: [...VARIANT_TYPES] }).enabled).toEqual(['choice'])
  })

  it('shows a reversed card among the others while studying', () => {
    const seen = new Set<string>()
    for (let id = 1; id < 200; id++)
      seen.add(presentationFor({ id, reps: 0, back: 'b', variants: [{ type: 'reversed' }] }, DEFAULT_CARD_TYPE_SETTINGS).type)
    expect([...seen].sort()).toEqual(['basic', 'reversed'])
  })

  it('accepts every type and trims its texts', () => {
    expect(parseVariant({ ...choice, question: '  Which?  ' })).toMatchObject({ question: 'Which?' })
    expect(parseVariant({ type: 'trueFalse', statement: 'Water boils at 100 °C at sea level', correct: true })).toMatchObject({ correct: true })
    expect(parseVariant(matching)).toEqual(matching)
    expect(parseVariant(cloze)).toEqual(cloze)
    expect(parseVariant(ordering)).toEqual(ordering)
    expect(parseVariant({ type: 'typed', answer: 'ATP' })).toEqual({ type: 'typed', question: '', answer: 'ATP' })
    expect(parseVariants(undefined)).toEqual([])
    expect(parseVariants(null)).toEqual([])
  })

  it('refuses variants that cannot be studied, saying why', () => {
    expect(() => parseVariant({ type: 'choice', options: [{ text: 'a', correct: false }, { text: 'b', correct: false }] })).toThrow(/right option/)
    expect(() => parseVariant({ type: 'choice', options: [{ text: 'a', correct: true }] })).toThrow(/at least 2/)
    expect(() => parseVariant({ type: 'choice', options: [{ text: 'a', correct: true }, { text: 'a', correct: false }] })).toThrow(/differ/)
    expect(() => parseVariant({ type: 'trueFalse', statement: 'x' })).toThrow(/true or false/)
    expect(() => parseVariant({ type: 'matching', pairs: [{ left: 'a', right: 'b' }] })).toThrow(/at least 2/)
    expect(() => parseVariant({ type: 'cloze', text: 'No gaps here' })).toThrow(/gap/)
    expect(() => parseVariant({ type: 'ordering', steps: ['a', 'b'] })).toThrow(/at least 3/)
    expect(() => parseVariant({ type: 'typed', answer: '  ' })).toThrow(/empty/)
    expect(() => parseVariant({ type: 'drawing' })).toThrow(/Unknown card type/)
    expect(() => parseVariants('choice')).toThrow(/list/)
  })

  it('accepts a plug-in variant and keeps its data', () => {
    const variant = { type: 'plugin', plugin: 'spell-quiz', kind: 'spell', data: { word: 'Straße', hints: [1, null, true] } }
    expect(parseVariant(variant)).toEqual(variant)
    expect(parseVariants([choice, variant])).toEqual([choice, variant])
    // a plug-in that is off or gone is not asked, but its card types are kept
    expect(parseVariant({ ...variant, plugin: 'gone', kind: 'unknown' })).toMatchObject({ plugin: 'gone', kind: 'unknown' })
    expect(variantSummary(parseVariant(variant))).toBe('spell-quiz · spell')
  })

  it('refuses plug-in variants with a bad id, no data, data that is not JSON or over 16 KB', () => {
    const ok = { type: 'plugin', plugin: 'spell-quiz', kind: 'spell', data: {} }
    expect(() => parseVariant({ ...ok, plugin: 'Bad Id' })).toThrow(/id of its plug-in/)
    expect(() => parseVariant({ ...ok, plugin: undefined })).toThrow(/id of its plug-in/)
    expect(() => parseVariant({ ...ok, kind: '1x' })).toThrow(/id of its kind/)
    expect(() => parseVariant({ type: 'plugin', plugin: 'a', kind: 'b' })).toThrow(/needs data/)
    expect(() => parseVariant({ ...ok, data: () => 1 })).toThrow(/JSON/)
    expect(() => parseVariant({ ...ok, data: { n: NaN } })).toThrow(/JSON/)
    expect(() => parseVariant({ ...ok, data: new Date() })).toThrow(/JSON/)
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    expect(() => parseVariant({ ...ok, data: cycle })).toThrow(/too deeply/)
    expect(parseVariant({ ...ok, data: { text: 'x'.repeat(16 * 1024 - 11) } })).toMatchObject({ kind: 'spell' })
    expect(() => parseVariant({ ...ok, data: { text: 'x'.repeat(16 * 1024) } })).toThrow(/too big/)
    expect(() => parseVariant({ ...ok, data: { text: 'ä'.repeat(9000) } })).toThrow(/too big/)
    expect(() => parseVariants([ok, { ...ok, kind: 'Bad' }])).toThrow(/Card type 2/)
  })

  it('does not take plug-in variants as AI suggestions', () => {
    const plugin = { type: 'plugin', plugin: 'a', kind: 'b', data: 1 }
    expect(parseSuggestions({ variants: [plugin, cloze] }, VARIANT_TYPES)).toEqual([cloze])
  })

  it('finds the gaps of a cloze text', () => {
    expect(clozeGaps('The {{mitochondrion}} makes {{ ATP }}.')).toEqual(['mitochondrion', 'ATP'])
  })
})

describe('choosing how a card is shown', () => {
  const card = (id: number, variants: Variant[], reps = 0) => ({ id, reps, back: '<p>Mitochondria</p>', variants })

  it('shows a card without variants as it is', () => {
    for (let id = 1; id < 50; id++) expect(presentationFor(card(id, []), DEFAULT_CARD_TYPE_SETTINGS)).toEqual({ type: 'basic' })
  })

  it('chooses at random among the basic card and the enabled variants', () => {
    const seen = new Set<string>()
    for (let id = 1; id < 200; id++) seen.add(presentationFor(card(id, [choice, cloze]), DEFAULT_CARD_TYPE_SETTINGS).type)
    expect([...seen].sort()).toEqual(['basic', 'choice', 'cloze'])
    const onlyCloze: CardTypeSettings = { ...DEFAULT_CARD_TYPE_SETTINGS, enabled: ['cloze'] }
    for (let id = 1; id < 100; id++) expect(['basic', 'cloze']).toContain(presentationFor(card(id, [choice, cloze]), onlyCloze).type)
  })

  it('keeps the choice for the same review and remembers which variant it is', () => {
    const a = presentationFor(card(7, [choice, cloze], 3), DEFAULT_CARD_TYPE_SETTINGS)
    expect(presentationFor(card(7, [choice, cloze], 3), DEFAULT_CARD_TYPE_SETTINGS)).toEqual(a)
    if (a.type !== 'basic') expect(a.index).toBe(a.type === 'choice' ? 0 : 1)
    const changes = new Set<string>()
    for (let reps = 0; reps < 40; reps++) changes.add(presentationFor(card(7, [choice, cloze], reps), DEFAULT_CARD_TYPE_SETTINGS).type)
    expect(changes.size).toBeGreaterThan(1)
  })

  it('asks any card as a typed answer when the learner wants that', () => {
    const settings = { ...DEFAULT_CARD_TYPE_SETTINGS, typeAnyCard: true }
    const seen = new Map<string, unknown>()
    for (let id = 1; id < 100; id++) {
      const p = presentationFor(card(id, []), settings)
      seen.set(p.type, p)
    }
    expect(seen.get('typed')).toEqual({ type: 'typed', question: '', answer: 'Mitochondria', index: null })
    // not when typed answers are switched off
    for (let id = 1; id < 100; id++) expect(presentationFor(card(id, []), { ...settings, enabled: ['choice'] }).type).toBe('basic')
  })

  describe('plug-in card types', () => {
    const spell: Variant = { type: 'plugin', plugin: 'spell-quiz', kind: 'spell', data: {} }
    const offered = new Set([pluginTypeKey('spell-quiz', 'spell')])
    const kinds = (variants: Variant[], settings: CardTypeSettings, set: ReadonlySet<string>): Set<string> => {
      const seen = new Set<string>()
      for (let id = 1; id < 200; id++) seen.add(presentationFor(card(id, variants), settings, set).type)
      return seen
    }

    it('asks one only while its plug-in is running and offers that kind, and the learner allows plug-in types', () => {
      expect(isAskable(spell, DEFAULT_CARD_TYPE_SETTINGS, offered)).toBe(true)
      expect(isAskable(spell, DEFAULT_CARD_TYPE_SETTINGS, new Set())).toBe(false)
      expect(isAskable(spell, DEFAULT_CARD_TYPE_SETTINGS, new Set([pluginTypeKey('spell-quiz', 'other')]))).toBe(false)
      expect(isAskable(spell, DEFAULT_CARD_TYPE_SETTINGS, new Set([pluginTypeKey('other', 'spell')]))).toBe(false)
      expect(isAskable(spell, { ...DEFAULT_CARD_TYPE_SETTINGS, pluginTypes: false }, offered)).toBe(false)
      // the list of built-in types does not matter to it, and its switch does not matter to them
      expect(isAskable(spell, { ...DEFAULT_CARD_TYPE_SETTINGS, enabled: [] }, offered)).toBe(true)
      expect(isAskable(cloze, { ...DEFAULT_CARD_TYPE_SETTINGS, pluginTypes: false }, offered)).toBe(true)
    })

    it('chooses it among the others and remembers which variant it is', () => {
      expect([...kinds([cloze, spell], DEFAULT_CARD_TYPE_SETTINGS, offered)].sort()).toEqual(['basic', 'cloze', 'plugin'])
      const chosen = [...Array(200).keys()].map((id) => presentationFor(card(id + 1, [cloze, spell]), DEFAULT_CARD_TYPE_SETTINGS, offered)).find((p) => p.type === 'plugin')
      expect(chosen).toMatchObject({ kind: 'spell', index: 1 })
    })

    it('never chooses it when it is not offered, off, or card types are off', () => {
      expect([...kinds([spell], DEFAULT_CARD_TYPE_SETTINGS, new Set())]).toEqual(['basic'])
      expect([...kinds([spell], { ...DEFAULT_CARD_TYPE_SETTINGS, pluginTypes: false }, offered)]).toEqual(['basic'])
      expect([...kinds([spell], { ...DEFAULT_CARD_TYPE_SETTINGS, on: false }, offered)]).toEqual(['basic'])
      expect(presentationFor(card(1, [spell]), DEFAULT_CARD_TYPE_SETTINGS)).toEqual({ type: 'basic' })
    })

    it('reads the switch, on by default', () => {
      expect(readCardTypeSettings({ on: true }).pluginTypes).toBe(true)
      expect(readCardTypeSettings({ pluginTypes: false }).pluginTypes).toBe(false)
    })
  })

  it('shows every card as it is when card types are off', () => {
    const off = { ...DEFAULT_CARD_TYPE_SETTINGS, on: false, typeAnyCard: true }
    for (let id = 1; id < 60; id++) expect(presentationFor(card(id, [choice, cloze]), off)).toEqual({ type: 'basic' })
  })

  it('shuffles in a stable order', () => {
    const items = ['a', 'b', 'c', 'd', 'e']
    expect(shuffled(items, 's')).toEqual(shuffled(items, 's'))
    expect([...shuffled(items, 's')].sort()).toEqual(items)
    expect(new Set(['1', '2', '3', '4', '5', '6'].map((seed) => shuffled(items, seed).join(''))).size).toBeGreaterThan(1)
  })

  it('reads the settings, also damaged or from an older version', () => {
    expect(readCardTypeSettings(undefined)).toEqual(DEFAULT_CARD_TYPE_SETTINGS)
    expect(readCardTypeSettings({ enabled: ['cloze', 'nonsense'], typeAnyCard: true, model: 'sonnet' })).toEqual({
      ...DEFAULT_CARD_TYPE_SETTINGS,
      enabled: ['cloze', 'reversed'],
      typeAnyCard: true
    })
    expect(readCardTypeSettings({ on: false, autoAi: true })).toMatchObject({ on: false, autoAi: true })
    expect(readCardTypeSettings('x').enabled).toEqual([...VARIANT_TYPES])
  })
})

describe('checking answers', () => {
  it('checks multiple choice: all right, mostly right, or wrong', () => {
    expect(checkAnswer(choice, { type: 'choice', chosen: [0, 1] })).toBe('right')
    expect(checkAnswer(choice, { type: 'choice', chosen: [0] })).toBe('partly')
    expect(checkAnswer(choice, { type: 'choice', chosen: [2, 3] })).toBe('wrong')
  })

  it('counts giving up as wrong, also when leaving everything out would be mostly right', () => {
    const oneRight: Variant = { type: 'choice', question: 'x', options: [{ text: 'a', correct: true }, ...['b', 'c', 'd'].map((text) => ({ text, correct: false }))] }
    expect(checkAnswer(oneRight, { type: 'choice', chosen: [] })).toBe('wrong')
    expect(checkAnswer(matching, { type: 'matching', chosen: [null, null, null] })).toBe('wrong')
    expect(checkAnswer(ordering, { type: 'ordering', order: [] })).toBe('wrong')
  })

  it('checks true or false', () => {
    const v: Variant = { type: 'trueFalse', statement: 'x', correct: false }
    expect(checkAnswer(v, { type: 'trueFalse', value: false })).toBe('right')
    expect(checkAnswer(v, { type: 'trueFalse', value: true })).toBe('wrong')
  })

  it('takes a matching task whose right items repeat, and counts equal ones alike', () => {
    const articles = parseVariant({ type: 'matching', prompt: 'Article', pairs: [{ left: 'libro', right: 'il' }, { left: 'gatto', right: 'il' }, { left: 'casa', right: 'la' }] })
    expect(articles.type).toBe('matching')
    if (articles.type !== 'matching') return
    expect(checkAnswer(articles, { type: 'matching', chosen: [1, 0, 2] })).toBe('right')
    expect(checkAnswer(articles, { type: 'matching', chosen: [2, 0, 1] })).toBe('wrong')
    expect(() => parseVariant({ type: 'matching', pairs: [{ left: 'a', right: '1' }, { left: 'a', right: '2' }] })).toThrow(/left must differ/)
    expect(() => parseVariant({ type: 'matching', pairs: [{ left: 'libro', right: 'il' }, { left: 'gatto', right: 'il' }] })).toThrow(/two different items on the right/)
    // gatto took the first "il" rightly and libro went wrong: libro's missed line goes to the other "il"
    expect(missedPairs(articles, [2, 0, null])).toEqual([
      { left: 0, right: 1 },
      { left: 2, right: 2 }
    ])
    const order = printOrder(articles, 'seed')
    const both = order.flatMap((k, at) => (k < 2 ? ['ABC'[at]] : [])).join('/')
    expect(printedAnswer(articles, 'seed').split(', ').slice(0, 2)).toEqual([`1 → ${both}`, `2 → ${both}`])
  })

  it('counts a cloze gap right apart from case and the kind of apostrophe', () => {
    const articles = parseVariant({ type: 'cloze', text: '{{lo}} zaino, {{l’}}amica, {{gli}} studenti, {{le}} case' })
    expect(checkAnswer(articles, { type: 'cloze', gaps: ['Lo', "L'", 'Gli', 'Le'] })).toBe('right')
    expect(compareTyped('l’amica', "l'amica")).toBe('right')
    expect(compareTyped('“Ciao”', '"ciao"')).toBe('right')
  })

  it('checks matching by the pairs connected right', () => {
    expect(checkAnswer(matching, { type: 'matching', chosen: [0, 1, 2] })).toBe('right')
    expect(checkAnswer(matching, { type: 'matching', chosen: [0, 1, null] })).toBe('partly')
    expect(checkAnswer(matching, { type: 'matching', chosen: [1, 0, 2] })).toBe('wrong')
  })

  it('checks cloze gaps like typed answers', () => {
    expect(checkAnswer(cloze, { type: 'cloze', gaps: ['Mitochondrion', 'atp'] })).toBe('right')
    expect(checkAnswer(cloze, { type: 'cloze', gaps: ['mitochondrin', 'ATP'] })).toBe('right')
    expect(checkAnswer(cloze, { type: 'cloze', gaps: ['nucleus', 'ATP'] })).toBe('wrong')
  })

  it('lets ordering steps repeat, and counts equal steps as right in each other\'s place', () => {
    const sms: Variant = { type: 'ordering', prompt: 'Spell SMS', steps: ['esse', 'emme', 'esse'] }
    expect(parseVariant(sms)).toEqual(sms)
    expect(() => parseVariant({ type: 'ordering', steps: ['a', 'a', 'a'] })).toThrow(/two different/)
    // the two "esse" swapped is still right
    expect(checkAnswer(sms, { type: 'ordering', order: [2, 1, 0] })).toBe('right')
    expect(checkAnswer(sms, { type: 'ordering', order: [1, 0, 2] })).toBe('wrong')
  })

  it('checks ordering by the steps in the right place', () => {
    expect(checkAnswer(ordering, { type: 'ordering', order: [0, 1, 2, 3] })).toBe('right')
    expect(checkAnswer(ordering, { type: 'ordering', order: [0, 1, 3, 2] })).toBe('wrong')
    expect(checkAnswer({ ...ordering, steps: ['a', 'b', 'c', 'd', 'e'] }, { type: 'ordering', order: [0, 1, 2, 4, 3] })).toBe('partly')
  })

  it('accepts typed answers that differ only in form, and leaves the rest to judge', () => {
    expect(compareTyped(' Mitochondria. ', 'mitochondria')).toBe('right')
    expect(compareTyped('Zellkern', 'Zellkérn')).toBe('right')
    // two letters swapped are two changes: left to judge
    expect(compareTyped('mitochondira', 'mitochondria')).toBeNull()
    expect(compareTyped('mitochondia', 'mitochondria')).toBe('right')
    expect(compareTyped('ATO', 'ATP')).toBeNull()
    expect(compareTyped('', 'ATP')).toBe('wrong')
    expect(compareTyped('the powerhouse of the cell', 'mitochondria')).toBeNull()
  })

  it('refuses an answer of another type', () => {
    expect(() => checkAnswer(choice, { type: 'trueFalse', value: true })).toThrow()
  })
})

describe('AI plug-ins', () => {
  it('reads a judgement', () => {
    expect(parseJudgement({ verdict: 'partly', feedback: ' Missing ATP. ' })).toEqual({ verdict: 'partly', feedback: 'Missing ATP.' })
    expect(() => parseJudgement({ verdict: 'maybe' })).toThrow()
  })

  it('keeps the valid suggestions of the asked types', () => {
    const suggested = { variants: [choice, { type: 'cloze', text: 'no gap' }, ordering, { type: 'typed', answer: 'ATP' }] }
    expect(parseSuggestions(suggested, ['choice', 'cloze', 'typed'])).toEqual([choice, { type: 'typed', question: '', answer: 'ATP' }])
    expect(parseSuggestions(null, VARIANT_TYPES)).toEqual([])
  })

  it('compares the text of a card, not its HTML', () => {
    expect(plainText('<p>Mito&shy;</p><p><b>chondria</b> &amp; ATP</p>')).toBe('Mito&shy;\nchondria & ATP')
  })
})

describe('pasting lists', () => {
  it('takes one item per line, without bullets or numbers', () => {
    expect(listLines('- Prophase\n2. Metaphase\r\n\n• Anaphase\nb) Telophase\n')).toEqual(['Prophase', 'Metaphase', 'Anaphase', 'Telophase'])
  })

  it('reads a matching pair from one line', () => {
    expect(pairFromLine('Mitochondrium – Zellatmung')).toEqual({ left: 'Mitochondrium', right: 'Zellatmung' })
    expect(pairFromLine('H: Hydrogen')).toEqual({ left: 'H', right: 'Hydrogen' })
    expect(pairFromLine('Ribosom\tProteinsynthese')).toEqual({ left: 'Ribosom', right: 'Proteinsynthese' })
    expect(pairFromLine('ATP')).toEqual({ left: 'ATP', right: '' })
  })
})

describe('printing', () => {
  it('prints the type that is easiest to tick on paper', () => {
    expect(printedVariant([cloze, ordering, choice])).toBe(choice)
    expect(printedVariant([cloze, ordering])).toBe(ordering)
    expect(printedVariant([])).toBeNull()
  })

  it('gives the answer in the letters it was printed with', () => {
    expect(printedAnswer(choice, 's')).toBe('Mitochondrion · Ribosome')
    expect(printedAnswer(cloze, 's')).toBe('mitochondrion · ATP')
    const order = printOrder(matching, 'seed')
    // the right item of pair 1 is printed at the letter of its place in the shuffled column
    expect(printedAnswer(matching, 'seed').split(', ')[0]).toBe(`1 → ${'ABC'[order.indexOf(0)]}`)
    const steps = printOrder(ordering, 'seed')
    expect(printedAnswer(ordering, 'seed').split(' → ').map((l) => (ordering as { steps: string[] }).steps[steps['ABCD'.indexOf(l)]])).toEqual([
      'Prophase',
      'Metaphase',
      'Anaphase',
      'Telophase'
    ])
  })
})

describe('other apps', () => {
  it('turns an Anki cloze note into a card with a cloze type', () => {
    expect(fromAnkiCloze('The {{c1::mitochondrion}} makes {{c2::<b>ATP</b>::energy}}.', '')).toEqual({
      front: 'The […] makes [energy].',
      back: 'The <b>mitochondrion</b> makes <b><b>ATP</b></b>.',
      variants: [{ type: 'cloze', text: 'The {{mitochondrion}} makes {{ATP}}.' }]
    })
    expect(fromAnkiCloze('A {{c1::gap}}', 'Extra')?.back).toBe('A <b>gap</b><br><br>Extra')
    expect(fromAnkiCloze('No cloze here', 'Back')).toBeNull()
  })
})

describe('telling AI assistants', () => {
  it('says whether card types are on and which come up', () => {
    expect(cardTypesStatus(DEFAULT_CARD_TYPE_SETTINGS)).toMatch(/^Card types are on\. Types that come up while studying: multiple choice, true or false/)
    expect(cardTypesStatus({ ...DEFAULT_CARD_TYPE_SETTINGS, enabled: ['cloze'], autoAi: true })).toMatch(/cloze; the app also adds types automatically/)
    expect(cardTypesStatus({ ...DEFAULT_CARD_TYPE_SETTINGS, on: false })).toMatch(/switched card types off/)
  })
})

describe('card types written by AI assistants', () => {
  it('accepts options as plain texts and true/false with "answer"', () => {
    expect(parseVariants([{ type: 'choice', question: '6?', options: ['sei', 'sette', 'otto'], correct: [0] }])).toEqual([
      { type: 'choice', question: '6?', options: [{ text: 'sei', correct: true }, { text: 'sette', correct: false }, { text: 'otto', correct: false }] }
    ])
    expect(parseVariant({ type: 'choice', options: ['sei', 'sette'], correct: 'sette' })).toMatchObject({ options: [{ correct: false }, { correct: true }] })
    expect(parseVariant({ type: 'trueFalse', statement: '„sette“ bedeutet 7.', answer: true })).toEqual({ type: 'trueFalse', statement: '„sette“ bedeutet 7.', correct: true })
  })

  it('accepts other names for the types and their fields', () => {
    expect(parseVariant({ type: 'ordering', items: ['sei', 'sette', 'otto'] })).toEqual({ type: 'ordering', prompt: '', steps: ['sei', 'sette', 'otto'] })
    expect(parseVariant({ type: 'multiple_choice', choices: ['a', 'b'], answer: 'b' })).toMatchObject({ type: 'choice', options: [{ correct: false }, { correct: true }] })
    expect(parseVariant({ type: 'true_false', question: 'x', answer: 'false' })).toEqual({ type: 'trueFalse', statement: 'x', correct: false })
    expect(parseVariant({ type: 'matching', pairs: [['uno', '1'], ['due', '2']] })).toMatchObject({ pairs: [{ left: 'uno', right: '1' }, { left: 'due', right: '2' }] })
    expect(parseVariant({ type: 'matching', pairs: { uno: '1', due: '2' } })).toMatchObject({ pairs: [{ left: 'uno', right: '1' }, { left: 'due', right: '2' }] })
    expect(parseVariant({ type: 'typed_answer', expected: 'sei' })).toEqual({ type: 'typed', question: '', answer: 'sei' })
  })

  it('says which card type is wrong and how it is written', () => {
    expect(() => parseVariants([{ type: 'typed', answer: 'sei' }, { type: 'trueFalse', statement: 'x' }])).toThrow(
      'Card type 2 (trueFalse): Say whether the statement is true or false. Write it as {"type":"trueFalse","statement":"…","correct":true}.'
    )
    expect(() => parseVariants([{ type: 'drawing' }])).toThrow(/^Card type 1: Unknown card type "drawing"\.$/)
  })
})

describe('joinVariants', () => {
  const typed = (answer: string): Variant => ({ type: 'typed', question: '', answer })

  it('never drops types that are there already, even over the limit', () => {
    const own = Array.from({ length: MAX_VARIANTS + 1 }, (_, i) => typed(`${i}`))
    expect(joinVariants(own, [typed('more')])).toEqual(own)
  })
})
