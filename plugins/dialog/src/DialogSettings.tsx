import { useEffect, useState } from 'react'
import { Segmented, SettingRow } from '@/components/ui'
import { Button } from '@/components/shadcn/button'
import { Label } from '@/components/shadcn/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/shadcn/select'
import { Switch } from '@/components/shadcn/switch'
import { useRun } from '@/hooks'
import type { Notify } from '@/util'
import { dialogClient, type DialogClient } from './client'
import styles from './settings.module.css'
import { loadVoices, speak } from './speech'
import {
  DIALOG_LANGUAGES,
  DIALOG_MODELS,
  OPENAI_VOICES,
  VOICE_ENGINES,
  type DialogConfig,
  type DialogLanguage,
  type DialogStatus,
  type VoiceEngine
} from './types'
import type { PluginUiApi } from '../../../src/shared/pluginUi'

const OTHER = '__other'
const BEST_VOICE = '__best'

const SAMPLE: Record<string, string> = {
  de: 'Hallo! So klingt die Stimme, mit der ich dich abfrage.',
  en: 'Hi! This is the voice I will quiz you with.'
}

/** Settings › Dialog mode: the OpenAI key and model, and the voice. */
export function DialogSettings({ api, notify }: { api: PluginUiApi; notify: Notify }) {
  const [client] = useState<DialogClient>(() => dialogClient(api))
  const [status, setStatus] = useState<DialogStatus | null>(null)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [key, setKey] = useState('')
  // a model that is not in the list is entered by its id
  const [otherModel, setOtherModel] = useState(false)
  const [modelId, setModelId] = useState('')
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => {
      const [s, v] = await Promise.all([client.status(), loadVoices()])
      setStatus(s)
      setVoices(v)
      if (!DIALOG_MODELS.some(([id]) => id === s.model)) {
        setOtherModel(true)
        setModelId(s.model)
      }
    })
  }, [run, client])

  if (!status) return null
  const change = (c: Partial<DialogConfig>): void => void run(async () => setStatus(await client.configure(c)))
  // the voices for the default language, or German and English when that follows the card
  const languages = status.language === 'auto' ? ['de', 'en'] : [status.language]
  const shown = voices.filter((v) => languages.some((l) => v.lang.toLowerCase().startsWith(l)))
  const sampleLanguage = status.language === 'auto' ? 'de' : status.language

  return (
    <div className="settings">
      <p className="muted small">
        Study by talking: BrainSpace reads each card aloud as a question, listens to your answer with macOS speech recognition, and an
        OpenAI model checks it and tells you what was missing. Start it with “Talk” on a deck. The cards’ text is sent to OpenAI; your voice
        stays on this Mac. With the default model, a card costs a fraction of a cent.
      </p>

      <SettingRow label="OpenAI API key">
        {status.hasKey ? (
          <>
            <code className={styles.value}>sk-…{status.keyEnd}</code>
            <Button variant="outline" size="sm" onClick={() => void run(async () => setStatus(await client.setKey('')))}>
              Remove
            </Button>
          </>
        ) : (
          <>
            <input
              type="password"
              className={styles.keyInput}
              placeholder="sk-…"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && key.trim() && e.currentTarget.blur()}
              autoComplete="off"
              spellCheck={false}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={!key.trim()}
              onClick={() =>
                void run(async () => {
                  setStatus(await client.setKey(key))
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
        <p className="muted small">
          Create one at platform.openai.com › API keys. It is kept in this plug-in’s settings, never shown again, and only used for the
          dialog mode.
        </p>
      )}

      <SettingRow label="Model">
        <Select
          value={otherModel ? OTHER : status.model}
          onValueChange={(value) => {
            if (value === OTHER) {
              setOtherModel(true)
              setModelId('')
            } else {
              setOtherModel(false)
              change({ model: value })
            }
          }}
        >
          <SelectTrigger className={styles.select}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DIALOG_MODELS.map(([id, label]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
            <SelectItem value={OTHER}>Other model…</SelectItem>
          </SelectContent>
        </Select>
        {otherModel && (
          <input
            className={styles.keyInput}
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
        <Label>
          <Switch checked={status.sendImages} onCheckedChange={(sendImages) => change({ sendImages })} />
          {status.sendImages ? 'Sent to OpenAI' : 'Not sent'}
        </Label>
      </SettingRow>
      <p className="muted small">
        {status.sendImages
          ? 'The model sees the cards’ images (at low detail, a few hundred tokens each) and also grades what you say about them.'
          : 'When an answer includes an image, you are asked to describe it and then grade yourself: say “again”, “hard”, “good” or “easy”, or click.'}
      </p>
      <SettingRow label="Language">
        <Select value={status.language} onValueChange={(value) => change({ language: value as DialogLanguage, voice: null })}>
          <SelectTrigger className={styles.select}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DIALOG_LANGUAGES.map(([l, label]) => (
              <SelectItem key={l} value={l}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="muted small">Default; each deck can have its own in the dialog.</span>
      </SettingRow>
      <SettingRow label="Voice from">
        <Segmented value={status.engine} options={VOICE_ENGINES} onChange={(engine: VoiceEngine) => change({ engine })} />
      </SettingRow>
      <SettingRow label="Voice">
        {status.engine === 'openai' && (
          <Select value={status.openaiVoice} onValueChange={(openaiVoice) => change({ openaiVoice })}>
            <SelectTrigger className={styles.select}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OPENAI_VOICES.map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {status.engine === 'system' && <span className="muted small">The system voice set in macOS (see below)</span>}
        {status.engine === 'browser' && (
          <Select value={status.voice ?? BEST_VOICE} onValueChange={(voice) => change({ voice: voice === BEST_VOICE ? null : voice })}>
            <SelectTrigger className={styles.select}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={BEST_VOICE}>Best available</SelectItem>
              {shown.map((v) => (
                <SelectItem key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button variant="outline" size="sm" onClick={() => void run(() => speak(client, SAMPLE[sampleLanguage] ?? SAMPLE.en, sampleLanguage, status))}>
          Listen
        </Button>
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
        {status.engine === 'openai' && 'The most natural voice, in any language; it uses your API key (roughly 1–2 cents per minute of speech).'}
        {status.engine === 'system' &&
          'Apps cannot use Siri voices directly, but the system voice can be one: System Settings › Accessibility › Spoken Content › System voice, choose a Siri voice. It speaks one language, so pick the one you study in.'}
        {status.engine === 'browser' &&
          'Nicer voices: System Settings › Accessibility › Spoken Content › System voice › Manage Voices, e.g. a “Premium” one. Restart BrainSpace afterwards.'}
      </p>
      {!status.speechAvailable && (
        <p className={`${styles.warning} small`}>Speech recognition is missing: it needs macOS and a plug-in built there with the Xcode command line tools.</p>
      )}
    </div>
  )
}
