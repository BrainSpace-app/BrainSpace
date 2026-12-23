import type { CardProgress } from './api'

export function wellKnownShare({ new: fresh, learning, young, mature }: CardProgress): number {
  const active = fresh + learning + young + mature
  return active === 0 ? 0 : Math.round((mature / active) * 100)
}
