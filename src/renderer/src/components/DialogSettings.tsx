import styles from '../css/SettingsFields.module.css'
import { Input } from './shadcn/input'
import { Button } from './shadcn/button'
import { useEffect, useState } from 'react'
import {
  DIALOG_LANGUAGES,
  DIALOG_MODELS,
  OPENAI_VOICES,
  VOICE_ENGINES,
  type DialogConfig,
  type DialogLanguage,
  type DialogStatus,
  type VoiceEngine
} from '../../../shared/dialog'
import { useRun } from '../hooks'
import { loadVoices, speak } from '../speech'
import type { Notify } from '../util'
import { SettingsSelect, SettingRow, SettingsSection, SettingsSwitch } from './SettingsFields'
import { HelpLink } from './HelpLink'

const OTHER = '__other'

const SAMPLE: Record<string, string> = {
  de: 'Hallo! So klingt die Stimme, mit der ich dich abfrage.',
  en: 'Hi! This is the voice I will quiz you with.'
}

/** Settings › Dialog mode: the OpenAI key and model, and the voice. */
export function DialogSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<DialogStatus | null>(null)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [key, setKey] = useState('')
  // a model that is not in the list is entered by its id
  const [otherModel, setOtherModel] = useState(false)
  const [modelId, setModelId] = useState('')
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => {
      const [s, v] = await Promise.all([window.api.dialogStatus(), loadVoices()])
      setStatus(s)
      setVoices(v)
      if (!DIALOG_MODELS.some(([id]) => id === s.model)) {
        setOtherModel(true)
        setModelId(s.model)
      }
    })
  }, [run])

  if (!status) return null
  const change = (c: Partial<DialogConfig>): void => void run(async () => setStatus(await window.api.dialogConfigure(c)))
  // the voices for the default language, or German and English when that follows the card
  const languages = status.language === 'auto' ? ['de', 'en'] : [status.language]
  const shown = voices.filter((v) => languages.some((l) => v.lang.toLowerCase().startsWith(l)))
  const sampleLanguage = status.language === 'auto' ? 'de' : status.language

  return (
    <SettingsSection title="Dialog mode" actions={<HelpLink to="ai#dialog-mode" label="About the dialog mode" />}>
      <p className={styles.description}>
        Study by talking: BrainSpace reads each card aloud as a question, listens to your answer with macOS speech
        recognition, and an OpenAI model checks it and tells you what was missing. Start it with “Talk” on a deck. The
        cards’ text is sent to OpenAI; your voice stays on this Mac. With the default model, a card costs a fraction of
        a cent.
      </p>

      <SettingRow label="OpenAI API key">
        {status.hasKey ? (
          <>
            <code className={styles.value}>sk-…{status.keyEnd}</code>
            <Button variant="outline" size="sm" onClick={() => void run(async () => setStatus(await window.api.dialogSetKey('')))}>
              Remove
            </Button>
          </>
        ) : (
          <>
            <Input
              type="password"
              aria-label="OpenAI API key"
              placeholder="sk-…"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && key.trim() && e.currentTarget.blur()}
              autoComplete="off"
              spellCheck={false}
            />
            <Button variant="outline" size="sm"
              disabled={!key.trim()}
              onClick={() =>
                void run(async () => {
                  setStatus(await window.api.dialogSetKey(key))
                  setKey('')
                  notify('API key saved')
                })
              }
            >
              Save
            </Button>
          </>
        )}
      </SettingRow>
      {!status.hasKey && (
        <p className={styles.description}>
          Create one at platform.openai.com › API keys. It is kept in the local database, never shown again, and only
          used for the dialog mode.
        </p>
      )}

      <SettingRow label="Model">
        <SettingsSelect value={otherModel ? OTHER : status.model}
          options={[...DIALOG_MODELS, [OTHER, 'Other model…']]}
          onChange={(model) => {
            setOtherModel(model === OTHER)
            if (model === OTHER) setModelId('')
            else change({ model })
          }} />
        {otherModel && (
          <Input
            aria-label="Custom model ID"
            placeholder="Model id, e.g. gpt-5.4-nano"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={() => modelId.trim() && modelId.trim() !== status.model && change({ model: modelId.trim() })}
            spellCheck={false}
          />
        )}
      </SettingRow>
      <SettingRow label="Card images">
        <SettingsSwitch checked={status.sendImages} onCheckedChange={(sendImages) => change({ sendImages })} />
      </SettingRow>
      <p className={styles.description}>
        {status.sendImages
          ? 'The model sees the cards’ images (at low detail, a few hundred tokens each) and also grades what you say about them.'
          : 'When an answer includes an image, you are asked to describe it and then grade yourself: say “again”, “hard”, “good” or “easy”, or click.'}
      </p>
      <SettingRow label="Language">
        <SettingsSelect value={status.language} options={DIALOG_LANGUAGES}
          onChange={(language: DialogLanguage) => change({ language, voice: null })} />
        <span className={styles.description}>Default; each deck can have its own in the dialog.</span>
      </SettingRow>
      <SettingRow label="Voice from">
        <SettingsSelect value={status.engine} options={VOICE_ENGINES} onChange={(engine: VoiceEngine) => change({ engine })} />
      </SettingRow>
      <SettingRow label="Voice">
        {status.engine === 'openai' && (
          <SettingsSelect value={status.openaiVoice} options={OPENAI_VOICES} label="OpenAI voice"
            onChange={(openaiVoice) => change({ openaiVoice })} />
        )}
        {status.engine === 'system' && <span className={styles.description}>The system voice set in macOS (see below)</span>}
        {status.engine === 'browser' && (
          <SettingsSelect value={status.voice ?? ''} label="Browser voice"
            options={[["", 'Best available'], ...shown.map((voice): [string, string] => [voice.name, `${voice.name} (${voice.lang})`]) ]}
            onChange={(voice) => change({ voice: voice || null })} />
        )}
        <Button variant="outline" size="sm"
          onClick={() => void run(() => speak(SAMPLE[sampleLanguage] ?? SAMPLE.en, sampleLanguage, status))}
        >
          Listen
        </Button>
      </SettingRow>
      <SettingRow label="Speed">
        <SettingsSelect
          value={String(status.rate)}
          options={[
            ['0.85', 'Slow'],
            ['1', 'Normal'],
            ['1.15', 'Fast']
          ]}
          onChange={(rate) => change({ rate: Number(rate) })}
        />
      </SettingRow>
      <p className={styles.description}>
        {status.engine === 'openai' &&
          'The most natural voice, in any language; it uses your API key (roughly 1–2 cents per minute of speech).'}
        {status.engine === 'system' &&
          'Apps cannot use Siri voices directly, but the system voice can be one: System Settings › Accessibility › Spoken Content › System voice, choose a Siri voice. It speaks one language, so pick the one you study in.'}
        {status.engine === 'browser' &&
          'Nicer voices: System Settings › Accessibility › Spoken Content › System voice › Manage Voices, e.g. a “Premium” one. Restart BrainSpace afterwards.'}
      </p>
      {!status.speechAvailable && (
        <p className={styles.error}>Speech recognition is missing: it needs macOS and the Xcode command line tools (run pnpm native).</p>
      )}
    </SettingsSection>
  )
}
