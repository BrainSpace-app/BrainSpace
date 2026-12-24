import { Languages, Presentation, Square, Target, type LucideIcon } from 'lucide-react'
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

export function SpaceTemplateCards({
  templates = SPACE_TEMPLATES,
  onChoose
}: {
  templates?: readonly SpaceTemplate[]
  onChoose: (template: SpaceTemplate) => void
}) {
  return (
    <div className={styles.cards} role="group" aria-label="Templates">
      {templates.map((template) => {
        const Icon = ICONS[template.id]
        return (
          <Button key={template.id} variant="outline" className={styles.card} onClick={() => onChoose(template)}>
            <span className={styles.icon}><Icon /></span>
            <span className={styles.label}>
              <strong>{template.name}</strong>
              <span className={styles.description}>{template.description}</span>
            </span>
          </Button>
        )
      })}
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
