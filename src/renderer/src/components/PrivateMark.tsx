import { Lock, Users, type LucideIcon } from 'lucide-react'
import styles from '../css/PrivateMark.module.css'

interface MarkProps {
  corner?: boolean
}

function Mark({ icon: Icon, label, corner = false }: MarkProps & { icon: LucideIcon; label: string }) {
  return (
    <span role="img" aria-label={label} title={label} className={`${styles.mark} ${corner ? styles.corner : ''}`}>
      <Icon aria-hidden />
    </span>
  )
}

export const PrivateMark = ({ corner }: MarkProps) => <Mark icon={Lock} label="Only for you" corner={corner} />

export const SharedMark = ({ corner }: MarkProps) => <Mark icon={Users} label="Shared with everyone here" corner={corner} />
