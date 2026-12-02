import type { ComponentProps } from 'react'
import { Toggle as TogglePrimitive } from 'radix-ui'
import styles from '../../css/toggle.module.css'

function Toggle({ className = '', ...props }: ComponentProps<typeof TogglePrimitive.Root>) {
  return <TogglePrimitive.Root data-slot="toggle" className={`${styles.toggle} ${className}`} {...props} />
}
export { Toggle }
