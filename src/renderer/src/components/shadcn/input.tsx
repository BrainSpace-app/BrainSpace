import styles from '@/css/input.module.css'
import type { ComponentProps } from "react"

function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={`${styles.input} ${className ?? ''}`}
      {...props}
    />
  )
}

export { Input }
