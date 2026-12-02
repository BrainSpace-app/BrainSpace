import { createElement } from 'react'
import type { PluginVariant } from '../../../shared/cardTypes'
import type { PluginCardTypeAnswer } from '../../../shared/pluginUi'
import { CardTypeIcon } from '../components/CardTypeIcon'
import styles from '../css/CardTypes.module.css'
import { useHostFor } from './host'
import { PluginBoundary } from './PluginBoundary'
import type { Contribution } from './registry'

/** The registered card type a plug-in variant is asked with, or undefined (not loaded, not registered). */
export const cardTypeOf = (types: readonly Contribution<'cardType'>[], variant: Pick<PluginVariant, 'plugin' | 'kind'>): Contribution<'cardType'> | undefined =>
  types.find((t) => t.pluginId === variant.plugin && t.item.id === variant.kind)

/** A card asked as a plug-in's card type; `onFail` is called when its renderer throws, so the plain card can take its place. */
export function PluginQuestion({
  type,
  card,
  data,
  onAnswer,
  onFail
}: {
  type: Contribution<'cardType'>
  card: { id: number; front: string; back: string }
  data: unknown
  onAnswer: (answer: PluginCardTypeAnswer) => void
  onFail: () => void
}) {
  const host = useHostFor()(type.pluginId)
  return (
    <div className={styles.study}>
      <span className={styles.cornerType} title={type.item.label} aria-label={type.item.label}>
        <CardTypeIcon type="plugin" size={14} />
      </span>
      <PluginBoundary pluginId={type.pluginId} fallback="none" onFail={onFail}>
        {createElement(type.item.render, { card, data, host, onAnswer })}
      </PluginBoundary>
    </div>
  )
}
