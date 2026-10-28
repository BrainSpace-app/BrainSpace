import { LearningSteps, type StateContext } from '..'

/** Mirrors `StateContext::defaults_for_testing()` in Anki. */
export function defaultsForTesting(overrides: Partial<StateContext> = {}): StateContext {
  return {
    fuzzFactor: null,
    steps: new LearningSteps([1, 10]),
    graduatingIntervalGood: 1,
    graduatingIntervalEasy: 4,
    initialEaseFactor: 2.5,
    hardMultiplier: 1.2,
    easyMultiplier: 1.3,
    intervalMultiplier: 1,
    maximumReviewInterval: 36500,
    leechThreshold: 8,
    relearnSteps: new LearningSteps([10]),
    lapseMultiplier: 0,
    minimumLapseInterval: 1,
    fsrsNextStates: null,
    fsrsShortTermWithStepsEnabled: false,
    fsrsAllowShortTerm: false,
    ...overrides
  }
}
