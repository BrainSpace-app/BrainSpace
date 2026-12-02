import { CARD_TYPE_SETTING, TYPE_LABELS, VARIANT_TYPES, readCardTypeSettings, type CardTypeSettings as Settings } from '../../../shared/cardTypes'
import { usePluginProvides } from '../plugins/info'
import { useSetting } from '../settings'
import styles from '../css/CardTypes.module.css'
import { SettingRow } from './ui'
import { HelpLink } from './HelpLink'
import { CardTypeIcon } from './CardTypeIcon'

/** The learner's card types settings, shared by Settings, the card editor and studying. */
export const useCardTypeSettings = (): [Settings, (change: Partial<Settings>) => void] => {
  const [settings, setSettings] = useSetting(CARD_TYPE_SETTING, readCardTypeSettings)
  return [settings, (change) => setSettings((s) => ({ ...s, ...change }))]
}

/** Settings › Card types: the feature on or off, which types come up while studying, and what AI does. */
export function CardTypeSettings() {
  const [settings, change] = useCardTypeSettings()
  const suggests = usePluginProvides('cards.suggestVariants')
  const judges = usePluginProvides('study.judgeTypedAnswer')
  const offersTypes = usePluginProvides('card.type')
  const toggle = (type: (typeof VARIANT_TYPES)[number], on: boolean): void =>
    change({ enabled: VARIANT_TYPES.filter((t) => (t === type ? on : settings.enabled.includes(t))) })

  return (
    <section className="panel settings">
      <h2>
        Card types <HelpLink to="card-types#settings-for-card-types" label="About card types" />
      </h2>
      <SettingRow label="Card types">
        <label className="switch">
          <input type="checkbox" checked={settings.on} onChange={(e) => change({ on: e.target.checked })} />
          <span className="switch-track" />
          {settings.on ? 'On' : 'Off · every card is studied as front and back'}
        </label>
      </SettingRow>
      {settings.on && (
        <>
          <p className="muted small">
            Besides its front and back, a card can have other types: multiple choice, true or false, matching, cloze,
            ordering and typed answer. Add them in the card editor{suggests ? ', by hand or with the AI plug-in,' : ''} or through MCP. A card
            keeps one schedule; while studying it is shown at random as the basic card or as one of its types.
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
          {offersTypes && (
            <SettingRow label="Plug-in types">
              <label className="switch">
                <input type="checkbox" checked={settings.pluginTypes} onChange={(e) => change({ pluginTypes: e.target.checked })} />
                <span className="switch-track" />
                Also ask the card types that plug-ins add
              </label>
            </SettingRow>
          )}
          {suggests && (
            <SettingRow label="New cards">
              <label className="switch">
                <input type="checkbox" checked={settings.autoAi} onChange={(e) => change({ autoAi: e.target.checked })} />
                <span className="switch-track" />
                Automatically add other card types to every card you add
              </label>
            </SettingRow>
          )}
          <SettingRow label="Typed answers">
            <label className="switch">
              <input
                type="checkbox"
                checked={settings.typeAnyCard}
                disabled={!settings.enabled.includes('typed')}
                onChange={(e) => change({ typeAnyCard: e.target.checked })}
              />
              <span className="switch-track" />
              Also on cards without a typed answer type
            </label>
          </SettingRow>
          {judges && (
            <SettingRow label="Checking">
              <label className="switch">
                <input type="checkbox" checked={settings.claudeChecks} onChange={(e) => change({ claudeChecks: e.target.checked })} />
                <span className="switch-track" />
                AI checks typed answers
              </label>
            </SettingRow>
          )}
          <p className="muted small">
            Typed answers that match apart from case, accents or a typo count as right on their own
            {judges ? '; otherwise the AI plug-in judges what you meant (the card and your answer go to its AI service)' : '; otherwise you compare the answers yourself'}.
          </p>
        </>
      )}
    </section>
  )
}
