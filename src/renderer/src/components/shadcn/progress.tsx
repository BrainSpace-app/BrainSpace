import styles from '@/css/progress.module.css'
import * as React from "react"

import { Progress as ProgressPrimitive } from "radix-ui"

/** `color`: the bar's color; the accent when left out. */
function Progress({
  className,
  value,
  color,
  style,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & { color?: string }) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={`${styles.progress} ${className ?? ''}`}
      style={color ? { ...style, ['--progress-color' as string]: color } : style}
      value={value}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={styles.progressIndicator}
        style={{ transform: `translateX(-${100 - (value ?? 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
