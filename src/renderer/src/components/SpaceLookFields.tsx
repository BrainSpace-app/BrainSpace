import { Check, Puzzle } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { backgroundKey, findBackground, type PluginBackground } from '../../../shared/pluginBackgrounds'
import { pluginOfBackground, SPACE_COLORS, SPACE_PATTERNS, type SpaceColor, type SpaceLook, type SpacePattern } from '../../../shared/spaces'
import styles from '../css/SpaceLookFields.module.css'
import { useSpaceBackgrounds } from '../plugins/backgrounds'
import { usePluginLabel } from '../plugins/info'
import { spaceSurface } from '../spaceLook'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

const COLOR_NAMES: Record<SpaceColor, string> = {
  plain: 'Plain', sky: 'Sky', aqua: 'Aqua', mint: 'Mint', sun: 'Sun', sand: 'Sand', peach: 'Peach', rose: 'Rose', lilac: 'Lilac', slate: 'Slate'
}
const PATTERN_NAMES: Record<SpacePattern, string> = {
  none: 'None', dots: 'Dots', grid: 'Grid', lines: 'Lines', stripes: 'Stripes', diamonds: 'Diamonds', checks: 'Checks', rings: 'Rings', waves: 'Waves'
}

function Choices({
  label,
  chosenName,
  icon,
  className,
  value,
  onChoose,
  children
}: {
  label: string
  chosenName?: string
  icon?: ReactNode
  className: string
  value: string
  onChoose: (value: string) => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className={styles.field}>
      <p className={styles.caption}>
        {icon}
        <span id={id}>{label}</span>
        {chosenName && <span className={styles.chosen}>{chosenName}</span>}
      </p>
      <ToggleGroup type="single" value={value} onValueChange={(next) => onChoose(next || value)} aria-labelledby={id} className={className}>
        {children}
      </ToggleGroup>
    </div>
  )
}

function Tile({ value, name, surface }: { value: string; name: string; surface: ReturnType<typeof spaceSurface> }) {
  return (
    <ToggleGroupItem value={value} title={name} className={styles.tile}>
      <span className={`${surface.className} ${styles.sample}`} style={surface.style}>
        <Check aria-hidden="true" />
      </span>
      <span className={styles.name}>{name}</span>
    </ToggleGroupItem>
  )
}

function MissingBackground({ background }: { background: string }) {
  const plugin = usePluginLabel(pluginOfBackground(background))
  return <p className={styles.note}>The background chosen before is from “{plugin}”, which is not on here, so this color and pattern show instead.</p>
}

export function SpaceLookFields({ look, onChange }: { look: SpaceLook; onChange: (look: SpaceLook) => void }) {
  const groups = useSpaceBackgrounds()
  const own = findBackground(groups, look.background)
  const { color, pattern } = look
  const choose = (next: SpaceLook): void => {
    if (next.color !== color || next.pattern !== pattern || next.background !== look.background) onChange(next)
  }
  const chooseBackground = (pluginId: string, backgrounds: readonly PluginBackground[], key: string): void => {
    const background = backgrounds.find(({ id }) => backgroundKey(pluginId, id) === key)
    if (background) choose({ color: background.color, pattern: background.pattern, background: key })
  }
  return (
    <div className={styles.fields}>
      <Choices
        label="Color"
        chosenName={own ? undefined : COLOR_NAMES[color]}
        className={styles.colors}
        value={own ? '' : color}
        onChoose={(next) => choose({ color: next as SpaceColor, pattern })}
      >
        {SPACE_COLORS.map((c) => (
          <ToggleGroupItem key={c} value={c} aria-label={COLOR_NAMES[c]} title={COLOR_NAMES[c]} className={styles.color}>
            <span className={`${spaceSurface({ color: c, pattern: 'none' }).className} ${styles.sample}`}>
              <Check aria-hidden="true" />
            </span>
          </ToggleGroupItem>
        ))}
      </Choices>
      <Choices label="Pattern" className={styles.patterns} value={own ? '' : pattern} onChoose={(next) => choose({ color, pattern: next as SpacePattern })}>
        {SPACE_PATTERNS.map((p) => (
          <Tile key={p} value={p} name={PATTERN_NAMES[p]} surface={spaceSurface({ color, pattern: p })} />
        ))}
      </Choices>
      {groups.map(({ pluginId, pluginName, backgrounds }) => (
        <Choices
          key={pluginId}
          label={`From ${pluginName}`}
          icon={<Puzzle aria-hidden="true" />}
          className={styles.patterns}
          value={own ? look.background! : ''}
          onChoose={(key) => chooseBackground(pluginId, backgrounds, key)}
        >
          {backgrounds.map((background) => {
            const key = backgroundKey(pluginId, background.id)
            return <Tile key={key} value={key} name={background.label} surface={spaceSurface({ color, pattern, background: key }, groups)} />
          })}
        </Choices>
      ))}
      {look.background && !own && (
        <MissingBackground background={look.background} />
      )}
    </div>
  )
}
