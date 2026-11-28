import type { ComponentProps } from 'react'
import styles from '../../css/button-group.module.css'

function ButtonGroup({ className = '', ...props }: ComponentProps<'div'>) {
  return <div role="group" data-slot="button-group" data-orientation="horizontal" className={`${styles.buttonGroup} ${className}`} {...props} />
}

export { ButtonGroup }
