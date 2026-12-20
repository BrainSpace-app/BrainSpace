import { describe, expect, it } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import { readOnboardingSeen, SCENES, showsOnboarding } from './onboarding'
import { createSoundtrack } from './onboardingSound'

const deck = (cards: number): DeckInfo => ({ id: 1, name: 'Default', parentId: null, depth: 0, path: 'Default', total: cards }) as unknown as DeckInfo

describe('onboarding', () => {
  it('shows once the decks are loaded, over a library without cards, until it was seen', () => {
    expect(showsOnboarding(false, [deck(0)])).toBe(true)
    expect(showsOnboarding(false, [])).toBe(false)
    expect(showsOnboarding(false, [deck(3)])).toBe(false)
    expect(showsOnboarding(true, [deck(0)])).toBe(false)
  })

  it('counts only a stored true as seen', () => {
    expect(readOnboardingSeen(true)).toBe(true)
    expect(readOnboardingSeen(undefined)).toBe(false)
    expect(readOnboardingSeen('yes')).toBe(false)
  })

  it('gives every scene a chord', () => {
    for (const scene of SCENES) expect(scene.chord.length).toBeGreaterThan(0)
  })

  it('stays silent where there is no Web Audio', () => {
    const sound = createSoundtrack(undefined)
    expect(() => {
      sound.play([220])
      sound.setMuted(true)
      sound.stop()
    }).not.toThrow()
  })
})
