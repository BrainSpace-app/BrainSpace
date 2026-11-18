import styles from '@/css/label.module.css'
import * as React from "react"

import { Label as LabelPrimitive } from "radix-ui"

function Label({
  className,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={className ? `${styles.label} ${className}` : styles.label}
      {...props}
    />
  )
}

export { Label }
