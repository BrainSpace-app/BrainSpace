import { Lock } from 'lucide-react'
import styles from '../css/PrivateMark.module.css'

const LABEL = 'Only for you'

export function PrivateMark({ corner = false }: { corner?: boolean }) {
  return (
    <span role="img" aria-label={LABEL} title={LABEL} className={`${styles.mark} ${corner ? styles.corner : ''}`}>
      <Lock aria-hidden />
    </span>
  )
}
