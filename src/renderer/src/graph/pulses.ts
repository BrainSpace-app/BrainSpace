// The impulses that travel along the brain view's fibres while nothing else happens. Which ones travel is a pure
// function of the time: nothing to keep between frames, and the same in a test as on screen. There are a number of
// slots; each sends an impulse along a route, rests, and sends the next along another.

/** An impulse on its way: along which route (an index into the routes in view, strongest first), and how far (0 to 1). */
export interface Impulse {
  route: number
  t: number
  /** which slot sent it */
  slot: number
}

/** How long a slot takes from one impulse to the next, in milliseconds: each slot a little different, so they drift apart. */
const PERIOD = 2600
const PERIOD_STEP = 190
/** The share of that time its impulse travels; the rest it rests. */
const TRAVEL = 0.45

/** A number from 0 to 1 that looks random but is the same for the same input (murmur3's finalizer). */
function unit(x: number): number {
  let h = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32
}

/**
 * The impulses travelling at time `now` (milliseconds), with `slots` slots, over `routes` routes. An impulse eases in
 * and out along its route. Strong routes (the first ones) are taken more often than weak ones.
 */
export function impulsesAt(now: number, slots: number, routes: number): Impulse[] {
  const travelling: Impulse[] = []
  if (routes <= 0) return travelling
  for (let slot = 0; slot < slots; slot++) {
    const period = PERIOD + PERIOD_STEP * (slot % 7)
    // each slot starts at another time
    const time = now + slot * 977
    const phase = (time % period) / period
    if (phase >= TRAVEL) continue
    const cycle = Math.floor(time / period)
    const u = unit(slot * 7919 + cycle)
    const linear = phase / TRAVEL
    travelling.push({ route: Math.min(routes - 1, Math.floor(routes * u * u)), t: linear * linear * (3 - 2 * linear), slot })
  }
  return travelling
}
