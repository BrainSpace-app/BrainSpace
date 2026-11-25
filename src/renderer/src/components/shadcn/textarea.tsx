import styles from '@/css/textarea.module.css'
import * as React from "react"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={`${styles.textarea} ${className ?? ''}`} {...props} />
}

export { Textarea }
