import { CARD_TYPE_SETTING, TYPE_LABELS, VARIANT_TYPES, readCardTypeSettings, type CardTypeSettings as Settings } from '../../../shared/cardTypes'
import { useSetting } from '../settings'
import styles from '../css/CardTypes.module.css'
import { SettingRow } from './ui'
import { CardTypeIcon } from './CardTypeIcon'

/** The learner's card types settings, shared by Settings, the card editor and studying. */
export const useCardTypeSettings = (): [Settings, (change: Partial<Settings>) => void] => {
  const [settings, setSettings] = useSetting(CARD_TYPE_SETTING, readCardTypeSettings)
  return [settings, (change) => setSettings((s) => ({ ...s, ...change }))]
}

/** Settings › Card types: which types come up while studying, and what Claude does. */
export function CardTypeSettings() {
  const [settings, change] = useCardTypeSettings()
  const toggle = (type: (typeof VARIANT_TYPES)[number], on: boolean): void =>
    change({ enabled: VARIANT_TYPES.filter((t) => (t === type ? on : settings.enabled.includes(t))) })

  return (
    <section className="panel settings">
      <h2>Card types</h2>
      <p className="muted small">
        Besides its front and back, a card can have variants: multiple choice, true or false, matching, cloze, ordering
        and typed answer. Add them in the card editor, by hand or suggested by Claude, or through MCP. A card keeps one
        schedule; while studying it is shown at random as the basic card or as one of its variants.
      </p>
      <SettingRow label="While studying">
        <div className={styles.typeChecks}>
          {VARIANT_TYPES.map((type) => (
            <label key={type} className={styles.check}>
              <input type="checkbox" checked={settings.enabled.includes(type)} onChange={(e) => toggle(type, e.target.checked)} />
              <CardTypeIcon type={type} size={14} />
              {TYPE_LABELS[type]}
            </label>
          ))}
        </div>
      </SettingRow>
      <SettingRow label="Typed answers">
        <label className="switch">
          <input
            type="checkbox"
            checked={settings.typeAnyCard}
            disabled={!settings.enabled.includes('typed')}
            onChange={(e) => change({ typeAnyCard: e.target.checked })}
          />
          <span className="switch-track" />
          Also on cards without a typed variant
        </label>
      </SettingRow>
      <SettingRow label="Checking">
        <label className="switch">
          <input type="checkbox" checked={settings.claudeChecks} onChange={(e) => change({ claudeChecks: e.target.checked })} />
          <span className="switch-track" />
          Claude checks typed answers
        </label>
      </SettingRow>
      <p className="muted small">
        Typed answers that match apart from case, accents or a typo count as right without AI. Otherwise Claude judges
        what you meant, with your Claude Code subscription (see Study assistant): the question, the expected answer and
        your answer are sent to Anthropic. Without it, you compare the answers yourself. On cards without a typed
        variant, the whole back is the expected answer, so Claude is the better judge there.
      </p>
    </section>
  )
}
