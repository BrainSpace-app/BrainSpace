// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

const DAY = 60 * 60 * 24

const toSecs = (minutes: number): number => Math.max(0, Math.trunc(minutes * 60))

export class LearningSteps {
  /** `steps` are in minutes. */
  constructor(private readonly steps: readonly number[]) {}

  /** Strip off 'learning today', and ensure index is in bounds. */
  private getIndex(remaining: number): number {
    const total = this.steps.length
    return Math.min(Math.max(total - (remaining % 1000), 0), Math.max(total - 1, 0))
  }

  private secsAtIndex(index: number): number | null {
    return index < this.steps.length ? toSecs(this.steps[index]) : null
  }

  againDelaySecsLearn(): number | null {
    return this.secsAtIndex(0)
  }

  hardDelaySecs(remaining: number): number | null {
    const idx = this.getIndex(remaining)
    // if current is invalid, try first step
    const current = this.secsAtIndex(idx) ?? this.secsAtIndex(0)
    if (current === null) return null
    return idx === 0 ? this.hardDelaySecsForFirstStep(current) : current
  }

  /**
   * Special case the hard interval for the first step to avoid equality with
   * the again interval. Also ensure it's smaller than the good interval,
   * at least with reasonable settings.
   */
  private hardDelaySecsForFirstStep(againSecs: number): number {
    const next = this.secsAtIndex(1)
    if (next !== null) {
      // average of first (again) and second (good) steps
      return maybeRoundInDays(Math.trunc((againSecs + next) / 2))
    }
    // 50% more than the again secs, but at most one day more
    // otherwise, a learning step of 3 days and a graduating interval of 4 days e.g.
    // would lead to the hard interval being larger than the good interval
    return maybeRoundInDays(Math.min(Math.trunc((againSecs * 3) / 2), againSecs + DAY))
  }

  goodDelaySecs(remaining: number): number | null {
    return this.secsAtIndex(this.getIndex(remaining) + 1)
  }

  currentDelaySecs(remaining: number): number {
    return this.secsAtIndex(this.getIndex(remaining)) ?? 0
  }

  remainingForGood(remaining: number): number {
    return Math.max(this.steps.length - (this.getIndex(remaining) + 1), 0)
  }

  remainingForFailed(): number {
    return this.steps.length
  }

  isEmpty(): boolean {
    return this.steps.length === 0
  }
}

/**
 * If the given interval in seconds surpasses 1 day, rounds it to a whole
 * number of days. Ensures that the user gets the same results earlier and
 * later in the day. Returns seconds.
 */
export function maybeRoundInDays(secs: number): number {
  return secs > DAY ? Math.round(secs / DAY) * DAY : secs
}
