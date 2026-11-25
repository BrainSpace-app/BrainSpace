import type { DeckInfo } from '../../../shared/api'
import type { DeckLook } from './scene'

// Each deck's hue, so that one deck's brain can be told from another's: from the colors of its icon (an emoji), else
// from the nearest parent deck's icon, else spread among its sibling decks.

/** Sibling decks get hues far apart, however many there are. */
const GOLDEN_ANGLE = 137.508
/** An icon this grey or greyer on average (chroma, 0–255) gives no hue: a faint tint, as of a grey telescope on a brown stand, still does. */
const GREY = 5
/** The icon is drawn this many pixels wide to read its colors. */
const SIZE = 32

/** The prevailing hue of RGBA pixels, in degrees; null when they are mostly grey or transparent. */
export function hueOfPixels(pixels: ArrayLike<number>): number | null {
  let [x, y, chromas, opaque] = [0, 0, 0, 0]
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    opaque++
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]]
    const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)]
    const chroma = most - least
    if (!chroma) continue
    const sector = most === r ? ((g - b) / chroma + 6) % 6 : most === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4
    const angle = (sector * Math.PI) / 3
    x += chroma * Math.cos(angle)
    y += chroma * Math.sin(angle)
    chromas += chroma
  }
  if (!opaque || chromas / opaque <= GREY) return null
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

const iconHues = new Map<string, number | null>()

/** The hue of an icon as the window draws it; null for a grey one, and without a canvas (in the tests). */
export function emojiHue(icon: string): number | null {
  const known = iconHues.get(icon)
  if (known !== undefined) return known
  let hue: number | null = null
  const context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (context) {
    context.canvas.width = context.canvas.height = SIZE
    context.font = `${0.8 * SIZE}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(icon, SIZE / 2, SIZE / 2)
    hue = hueOfPixels(context.getImageData(0, 0, SIZE, SIZE).data)
  }
  iconHues.set(icon, hue)
  return hue
}

type Deck = Pick<DeckInfo, 'id' | 'parentId' | 'icon'>

/** What the graph of the deck `shown` (null: all decks) takes its colors from. */
export function deckLook(decks: readonly Deck[], shown: number | null, iconHue: (icon: string) => number | null = emojiHue): DeckLook {
  const byId = new Map(decks.map((d) => [d.id, d]))
  const parentOf = (deck: Deck): Deck | undefined => (deck.parentId === null ? undefined : byId.get(deck.parentId))
  // by id, so that a new deck does not change its older siblings' hues
  const place = new Map<number, number>()
  const siblings = new Map<number | null, number>()
  for (const deck of [...decks].sort((a, b) => a.id - b.id)) {
    const count = siblings.get(deck.parentId) ?? 0
    place.set(deck.id, count)
    siblings.set(deck.parentId, count + 1)
  }
  const hues = new Map<number, number>()
  const hue = (id: number): number => {
    let found = hues.get(id)
    if (found === undefined) {
      for (let deck = byId.get(id); deck && found === undefined; deck = parentOf(deck)) {
        const fromIcon = deck.icon ? iconHue(deck.icon) : null
        if (fromIcon !== null) found = fromIcon
      }
      const parent = byId.get(id)?.parentId ?? null
      found ??= ((parent === null ? 0 : hue(parent)) + ((place.get(id) ?? id) + 1) * GOLDEN_ANGLE) % 360
      hues.set(id, found)
    }
    return found
  }
  const under = (id: number): number => {
    if (id === shown) return id
    for (let deck = byId.get(id); deck; deck = parentOf(deck)) if (deck.parentId === shown) return deck.id
    return id
  }
  return { shown, hue, under }
}
