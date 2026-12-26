import { mix } from '../graphLayout'

// Which impulses travel is a pure function of the time: nothing to keep between frames, and the same in a test as on
// screen. Each slot sends an impulse along a route, rests, and sends the next along another.

/** `route`: an index into the routes in view, strongest first; `t`: how far along, 0 to 1. */
export interface Impulse {
  route: number
  t: number
  slot: number
}

/** Milliseconds from one impulse of a slot to the next: each slot a little different, so they drift apart. */
const PERIOD = 2600
const PERIOD_STEP = 190
/** The share of that time its impulse travels; the rest it rests. */
const TRAVEL = 0.45

/** `now` in milliseconds. Strong routes (the first ones) are taken more often than weak ones. */
export function impulsesAt(now: number, slots: number, routes: number): Impulse[] {
  const travelling: Impulse[] = []
  if (routes <= 0) return travelling
  for (let slot = 0; slot < slots; slot++) {
    const period = PERIOD + PERIOD_STEP * (slot % 7)
    const time = now + slot * 977
    const phase = (time % period) / period
    if (phase >= TRAVEL) continue
    const cycle = Math.floor(time / period)
    const u = mix(slot * 7919 + cycle) / 2 ** 32
    const linear = phase / TRAVEL
    travelling.push({ route: Math.min(routes - 1, Math.floor(routes * u * u)), t: linear * linear * (3 - 2 * linear), slot })
  }
  return travelling
}
