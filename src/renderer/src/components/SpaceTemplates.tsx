import { ChartNoAxesColumn, Languages, Presentation, Square, Target, type LucideIcon } from 'lucide-react'
import { SPACE_TEMPLATES, type SpaceTemplate, type SpaceTemplateId } from '../../../shared/spaceTemplates'
import styles from '../css/SpaceTemplates.module.css'
import { Button } from './shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'

const ICONS: Record<SpaceTemplateId, LucideIcon> = {
  lecture: Presentation,
  language: Languages,
  exam: Target,
  empty: Square
}

const WITH_WIDGETS = SPACE_TEMPLATES.filter((template) => template.id !== 'empty')

function TemplateCard({
  icon: Icon,
  name,
  description,
  chosen,
  onChoose
}: {
  icon: LucideIcon
  name: string
  description: string
  chosen?: boolean
  onChoose: () => void
}) {
  return (
    <Button type="button" variant="outline" className={styles.card} aria-pressed={chosen} onClick={onChoose}>
      <span className={styles.icon}><Icon /></span>
      <span className={styles.label}>
        <strong>{name}</strong>
        <span className={styles.description}>{description}</span>
      </span>
    </Button>
  )
}

export function SpaceTemplateCards({
  templates = SPACE_TEMPLATES,
  onChoose
}: {
  templates?: readonly SpaceTemplate[]
  onChoose: (template: SpaceTemplate) => void
}) {
  return (
    <div className={styles.cards} role="group" aria-label="Templates">
      {templates.map((template) => (
        <TemplateCard key={template.id} icon={ICONS[template.id]} name={template.name} description={template.description} onChoose={() => onChoose(template)} />
      ))}
    </div>
  )
}

export function SpaceStartCards({
  standard,
  chosen,
  onChoose
}: {
  standard: string
  chosen: SpaceTemplate | null
  onChoose: (template: SpaceTemplate | null) => void
}) {
  return (
    <div className={styles.cards} role="group" aria-label="What the space starts with">
      <TemplateCard icon={ChartNoAxesColumn} name="Overview" description={standard} chosen={chosen === null} onChoose={() => onChoose(null)} />
      {SPACE_TEMPLATES.map((template) => (
        <TemplateCard
          key={template.id}
          icon={ICONS[template.id]}
          name={template.name}
          description={template.description}
          chosen={chosen?.id === template.id}
          onChoose={() => onChoose(template)}
        />
      ))}
    </div>
  )
}

export function SpaceTemplateDialog({ onChoose, onClose }: { onChoose: (template: SpaceTemplate) => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <DialogHeader>
          <DialogTitle>Apply a template</DialogTitle>
          <DialogDescription>It adds the groups this space does not have yet. Your widgets stay as they are.</DialogDescription>
        </DialogHeader>
        <div className={styles.body}>
          <SpaceTemplateCards templates={WITH_WIDGETS} onChoose={onChoose} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
