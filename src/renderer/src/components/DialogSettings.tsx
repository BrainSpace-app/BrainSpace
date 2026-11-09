import { useEffect, useState } from 'react'
import {
  DIALOG_LANGUAGES,
  VOICE_ENGINES,
  type DialogConfig,
  type DialogLanguage,
  type DialogStatus,
  type VoiceEngine
} from '../../../shared/dialog'
import { DEFAULT_MODEL, FALLBACK_MODELS, type ChatModel } from '../../../shared/chat'
import { useRun } from '../hooks'
import { loadVoices, speak } from '../speech'
import type { Notify } from '../util'
import { Segmented, SettingRow } from './ui'
import '../dialog.css'

const SAMPLE: Record<string, string> = {
  de: 'Hallo! So klingt die Stimme, mit der ich dich abfrage.',
  en: 'Hi! This is the voice I will quiz you with.'
}

/** Settings › Dialog mode: Claude Code and its model, and the voice. */
export function DialogSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<DialogStatus | null>(null)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  // the same models the study assistant offers, as Claude Code lists them
  const [models, setModels] = useState<ChatModel[]>([])
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => {
      const [s, v] = await Promise.all([window.api.dialogStatus(), loadVoices()])
      setStatus(s)
      setVoices(v)
    })
    // listing them starts Claude Code once, so the page does not wait for it
    window.api.chatModels().then(setModels, () => setModels([]))
  }, [run])

  if (!status) return null
  const change = (c: Partial<DialogConfig>): void => void run(async () => setStatus(await window.api.dialogConfigure(c)))
  // the voices for the default language, or German and English when that follows the card
  const languages = status.language === 'auto' ? ['de', 'en'] : [status.language]
  const shown = voices.filter((v) => languages.some((l) => v.lang.toLowerCase().startsWith(l)))
  const sampleLanguage = status.language === 'auto' ? 'de' : status.language
  const listed = models.length ? models : [{ value: DEFAULT_MODEL, displayName: 'Default model' }, ...FALLBACK_MODELS]
  // a model chosen earlier that Claude Code no longer lists stays visible
  const options = listed.some((m) => m.value === status.model) ? listed : [...listed, { value: status.model, displayName: status.model }]

  return (
    <section className="panel settings">
      <h2>Dialog mode</h2>
      <p className="muted small mcp-intro">
        Study by talking: BrainSpace reads each card aloud as a question, listens to your answer with macOS speech
        recognition, and Claude checks it and tells you what was missing. Start it with “Talk” on a deck. It runs on
        your own Claude subscription through Claude Code, like the study assistant, so there is no API key. The cards’
        text is sent to Anthropic; your voice stays on this Mac.
      </p>

      <SettingRow label="Claude Code">
        {status.claudeReady ? (
          <span className="muted small">Ready</span>
        ) : (
          <span className="dialog-error small">{status.claudeProblem} Set it up in Settings › Study assistant.</span>
        )}
      </SettingRow>

      <SettingRow label="Model">
        <select value={status.model} onChange={(e) => change({ model: e.target.value })}>
          {options.map((m) => (
            <option key={m.value} value={m.value}>
              {m.displayName}
            </option>
          ))}
        </select>
        <span className="muted small">The same models as the study assistant. Haiku answers fastest.</span>
      </SettingRow>
      <SettingRow label="Card images">
        <label className="switch">
          <input type="checkbox" checked={status.sendImages} onChange={(e) => change({ sendImages: e.target.checked })} />
          <span className="switch-track" />
          {status.sendImages ? 'Sent to Claude' : 'Not sent'}
        </label>
      </SettingRow>
      <p className="muted small">
        {status.sendImages
          ? 'Claude sees the cards’ images and also grades what you say about them.'
          : 'When an answer includes an image, you are asked to describe it and then grade yourself: say “again”, “hard”, “good” or “easy”, or click.'}
      </p>
      <SettingRow label="Language">
        <select value={status.language} onChange={(e) => change({ language: e.target.value as DialogLanguage, voice: null })}>
          {DIALOG_LANGUAGES.map(([l, label]) => (
            <option key={l} value={l}>
              {label}
            </option>
          ))}
        </select>
        <span className="muted small">Default; each deck can have its own in the dialog.</span>
      </SettingRow>
      <SettingRow label="Voice from">
        <Segmented value={status.engine} options={VOICE_ENGINES} onChange={(engine: VoiceEngine) => change({ engine })} />
      </SettingRow>
      <SettingRow label="Voice">
        {status.engine === 'system' && <span className="muted small">The system voice set in macOS (see below)</span>}
        {status.engine === 'browser' && (
          <select value={status.voice ?? ''} onChange={(e) => change({ voice: e.target.value || null })}>
            <option value="">Best available</option>
            {shown.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
        )}
        <button
          className="small-button"
          onClick={() => void run(() => speak(SAMPLE[sampleLanguage] ?? SAMPLE.en, sampleLanguage, status))}
        >
          Listen
        </button>
      </SettingRow>
      <SettingRow label="Speed">
        <Segmented
          value={String(status.rate)}
          options={[
            ['0.85', 'Slow'],
            ['1', 'Normal'],
            ['1.15', 'Fast']
          ]}
          onChange={(rate) => change({ rate: Number(rate) })}
        />
      </SettingRow>
      <p className="muted small">
        {status.engine === 'system' &&
          'Apps cannot use Siri voices directly, but the system voice can be one: System Settings › Accessibility › Spoken Content › System voice, choose a Siri voice. It speaks one language, so pick the one you study in.'}
        {status.engine === 'browser' &&
          'Nicer voices: System Settings › Accessibility › Spoken Content › System voice › Manage Voices, e.g. a “Premium” one. Restart BrainSpace afterwards.'}
      </p>
      {!status.speechAvailable && (
        <p className="dialog-error small">Speech recognition is missing: it needs macOS and the Xcode command line tools (run pnpm native).</p>
      )}
    </section>
  )
}
