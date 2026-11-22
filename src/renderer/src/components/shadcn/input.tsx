import styles from '@/css/input.module.css'
import * as React from "react"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={`${styles.input} ${className ?? ''}`} {...props} />
}

export { Input }
