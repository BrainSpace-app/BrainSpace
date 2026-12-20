// The introduction's soundtrack, made in the browser with Web Audio: a soft pad that changes chord with each scene
// and a bell when a scene begins. Nothing is downloaded or bundled.

export interface Soundtrack {
  play(chord: readonly number[]): void
  setMuted(muted: boolean): void
  stop(): void
}

const silent: Soundtrack = { play: () => {}, setMuted: () => {}, stop: () => {} }

const VOLUME = 0.16
const FADE_S = 0.8

type AudioContextClass = typeof AudioContext

export function createSoundtrack(Context: AudioContextClass | undefined = globalThis.AudioContext): Soundtrack {
  if (!Context) return silent
  let context: AudioContext
  try {
    context = new Context()
  } catch {
    return silent
  }
  const master = context.createGain()
  master.gain.value = 0
  const filter = context.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 1400
  const echo = context.createDelay()
  echo.delayTime.value = 0.38
  const feedback = context.createGain()
  feedback.gain.value = 0.32
  filter.connect(master)
  filter.connect(echo)
  echo.connect(feedback)
  feedback.connect(echo)
  echo.connect(master)
  master.connect(context.destination)

  let voices: { oscillator: OscillatorNode; gain: GainNode }[] = []
  let muted = false

  const release = (at: number): void => {
    for (const { oscillator, gain } of voices) {
      gain.gain.cancelScheduledValues(at)
      gain.gain.setValueAtTime(gain.gain.value, at)
      gain.gain.linearRampToValueAtTime(0, at + FADE_S)
      oscillator.stop(at + FADE_S + 0.1)
    }
    voices = []
  }

  const bell = (frequency: number, at: number): void => {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = frequency * 4
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 2.4)
    oscillator.connect(gain).connect(filter)
    oscillator.start(at)
    oscillator.stop(at + 2.5)
  }

  return {
    play(chord) {
      void context.resume().catch(() => {})
      const at = context.currentTime
      release(at)
      master.gain.cancelScheduledValues(at)
      master.gain.setValueAtTime(master.gain.value, at)
      master.gain.linearRampToValueAtTime(muted ? 0 : VOLUME, at + FADE_S)
      voices = chord.map((frequency, i) => {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.type = i === 0 ? 'sine' : 'triangle'
        oscillator.frequency.value = frequency
        oscillator.detune.value = (i % 2 === 0 ? -1 : 1) * 6
        gain.gain.setValueAtTime(0, at)
        gain.gain.linearRampToValueAtTime(i === 0 ? 0.5 : 0.22, at + FADE_S * 1.5)
        oscillator.connect(gain).connect(filter)
        oscillator.start(at)
        return { oscillator, gain }
      })
      bell(chord[chord.length - 1], at + 0.05)
    },
    setMuted(next) {
      muted = next
      const at = context.currentTime
      master.gain.cancelScheduledValues(at)
      master.gain.setValueAtTime(master.gain.value, at)
      master.gain.linearRampToValueAtTime(muted ? 0 : VOLUME, at + 0.3)
    },
    stop() {
      const at = context.currentTime
      master.gain.cancelScheduledValues(at)
      master.gain.setValueAtTime(master.gain.value, at)
      master.gain.linearRampToValueAtTime(0, at + 0.6)
      release(at)
      setTimeout(() => void context.close().catch(() => {}), 800)
    }
  }
}
