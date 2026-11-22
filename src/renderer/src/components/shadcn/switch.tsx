import type { ComponentProps } from 'react'
import { Switch as SwitchPrimitive } from 'radix-ui'
import styles from '../../css/switch.module.css'

function Switch({ className = '', ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root data-slot="switch" className={`${styles.switchRoot} ${className}`} {...props}>
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className={styles.thumb} />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
