import musicUrl from './sounds/music.mp3'
import sparkleUrl from './sounds/sparkle.mp3'
import whooshUrl from './sounds/whoosh.mp3'

export interface Soundtrack {
  /** Fades the music in; call it from the click that starts the introduction. */
  start(): void
  /** The sound of one scene changing to the next. */
  whoosh(): void
  /** The sound of the last scene arriving. */
  finale(): void
  setMuted(muted: boolean): void
  stop(): void
}

const silent: Soundtrack = { start: () => {}, whoosh: () => {}, finale: () => {}, setMuted: () => {}, stop: () => {} }

const MUSIC_VOLUME = 0.5
const EFFECT_VOLUME = 0.6
const FADE_S = 1.2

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
  master.connect(context.destination)
  const music = context.createGain()
  music.gain.value = 0
  music.connect(master)
  const effects = context.createGain()
  effects.gain.value = EFFECT_VOLUME
  effects.connect(master)

  const load = (url: string): Promise<AudioBuffer | null> =>
    fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .catch(() => null)
  const buffers = { music: load(musicUrl), whoosh: load(whooshUrl), sparkle: load(sparkleUrl) }

  const fade = (gain: GainNode, to: number, seconds: number): void => {
    const at = context.currentTime
    gain.gain.cancelScheduledValues(at)
    gain.gain.setValueAtTime(gain.gain.value, at)
    gain.gain.linearRampToValueAtTime(to, at + seconds)
  }

  const play = (buffer: Promise<AudioBuffer | null>, into: GainNode, loop = false): void => {
    void buffer.then((data) => {
      if (!data || context.state === 'closed') return
      const source = context.createBufferSource()
      source.buffer = data
      source.loop = loop
      source.connect(into)
      source.start()
    })
  }

  return {
    start() {
      void context.resume().catch(() => {})
      play(buffers.music, music, true)
      fade(music, MUSIC_VOLUME, FADE_S)
    },
    whoosh: () => play(buffers.whoosh, effects),
    finale: () => play(buffers.sparkle, effects),
    setMuted: (muted) => fade(master, muted ? 0 : 1, 0.3),
    stop() {
      fade(master, 0, 0.6)
      setTimeout(() => void context.close().catch(() => {}), 800)
    }
  }
}
