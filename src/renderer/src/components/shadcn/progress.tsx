import type { ComponentProps } from 'react'
import { Progress as ProgressPrimitive } from 'radix-ui'
import styles from '../../css/progress.module.css'

function Progress({ className = '', value, ...props }: ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root data-slot="progress" className={`${styles.root} ${className}`} value={value} {...props}>
      <ProgressPrimitive.Indicator data-slot="progress-indicator" className={styles.indicator} style={{ transform: `translateX(-${100 - (value ?? 0)}%)` }} />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
