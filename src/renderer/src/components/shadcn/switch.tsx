import styles from '@/css/switch.module.css'
import * as React from "react"

import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={className ? `${styles.switch} ${className}` : styles.switch}
      {...props}
    >
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className={styles.switchThumb} />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
