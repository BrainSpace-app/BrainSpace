import styles from '@/css/button-group.module.css'
import type { ComponentProps } from 'react'

/** Buttons joined into one control, as in a split button. */
function ButtonGroup({ className, ...props }: ComponentProps<'div'>) {
  return <div role="group" data-slot="button-group" className={`${styles.buttonGroup} ${className ?? ''}`} {...props} />
}

export { ButtonGroup }
