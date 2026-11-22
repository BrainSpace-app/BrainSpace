import type { DialogClient } from './client'
import type { DialogConfig } from './types'

// Speaking, in one of three ways (see VoiceEngine): OpenAI's text to speech, played here; the macOS system voice
// (Siri's, if chosen), through `say` in the plug-in's script; or the voices apps may use directly (speechSynthesis).

let voices: SpeechSynthesisVoice[] = []

/** Each voice once: WebKit lists some several times under the same name, and voices are chosen by name. */
const systemVoices = (): SpeechSynthesisVoice[] => {
  const seen = new Set<string>()
  return speechSynthesis.getVoices().filter((v) => !seen.has(v.name) && seen.add(v.name))
}

/** The system voices; the list fills in shortly after start. */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  voices = systemVoices()
  if (voices.length) return Promise.resolve(voices)
  return new Promise((resolve) => {
    const done = (): void => {
      voices = systemVoices()
      resolve(voices)
    }
    speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 1500)
  })
}

/** e.g. "de" → "de-DE", for the speech recognition. */
export const localeOf = (language: string): string =>
  ({ de: 'de-DE', en: 'en-US', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', nl: 'nl-NL', pt: 'pt-PT' })[language] ??
  `${language}-${language.toUpperCase()}`

/** macOS's usual voice per language; picked when no better (Premium, Enhanced) one is installed. */
const STANDARD = /^(Anna|Samantha|Daniel|Karen|Moira|Thomas|Amélie|Mónica|Paulina|Alice|Ellen|Xander|Joana|Luciana)\b/
/** Fun and old robotic voices, never picked by themselves. */
const NOVELTY =
  /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Ralph|Kathy|Grandma|Grandpa|Eddy|Flo|Reed|Rocko|Sandy|Shelley)\b/

/** The chosen voice if it speaks the language, else the best-sounding one that does. */
export function voiceFor(language: string, chosen: string | null): SpeechSynthesisVoice | undefined {
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(language.toLowerCase()))
  const quality = (v: SpeechSynthesisVoice): number =>
    (/premium/i.test(v.name) ? 6 : /enhanced|erweitert|verbessert/i.test(v.name) ? 5 : 0) +
    (STANDARD.test(v.name) ? 3 : 0) -
    (NOVELTY.test(v.name) ? 8 : 0) +
    (v.localService ? 1 : 0) +
    (v.lang.toLowerCase() === localeOf(language).toLowerCase() ? 1 : 0)
  return matching.find((v) => v.name === chosen) ?? [...matching].sort((a, b) => quality(b) - quality(a))[0]
}

// kept here: Chromium may drop an utterance that nothing refers to before it has finished
let speaking: SpeechSynthesisUtterance | null = null

let playing: { audio: HTMLAudioElement; done: () => void } | null = null
/** Counts calls, so a stop also drops speech that is still being fetched. */
let generation = 0

const mp3Blob = (base64: string): Blob => {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: 'audio/mpeg' })
}

/** Says `text`; resolves when it has been said or `stopSpeaking` interrupted it. */
export async function speak(client: DialogClient, text: string, language: string, config: DialogConfig): Promise<void> {
  stopSpeaking(client)
  const mine = ++generation
  if (config.engine === 'system') return client.say(text, config.rate)
  if (config.engine === 'openai') {
    const mp3 = await client.voice(text)
    if (mine !== generation) return
    const url = URL.createObjectURL(mp3Blob(mp3))
    const audio = new Audio(url)
    audio.playbackRate = config.rate
    await new Promise<void>((resolve) => {
      const done = (): void => {
        if (playing?.audio === audio) playing = null
        URL.revokeObjectURL(url)
        resolve()
      }
      playing = { audio, done }
      audio.onended = audio.onerror = done
      audio.play().catch(done)
    })
    return
  }
  return speakWithBrowser(text, language, config.voice, config.rate)
}

function speakWithBrowser(text: string, language: string, voice: string | null, rate: number): Promise<void> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text)
    u.lang = localeOf(language)
    const v = voiceFor(language, voice)
    if (v) u.voice = v
    u.rate = rate
    u.onend = u.onerror = () => {
      if (speaking === u) speaking = null
      resolve()
    }
    speaking = u
    speechSynthesis.speak(u)
  })
}

export function stopSpeaking(client: DialogClient): void {
  generation++
  speechSynthesis.cancel()
  if (playing) {
    playing.audio.pause()
    playing.done()
  }
  client.stopSaying().catch(() => {})
}
