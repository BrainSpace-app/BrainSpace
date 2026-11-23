import styles from '@/css/badge.module.css'
import * as React from "react"

type BadgeStyleProps = { variant?: "default" | "secondary" | "outline" | "destructive" }

function Badge({ className, variant = "default", ...props }: React.ComponentProps<"span"> & BadgeStyleProps) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={`${styles.badge} ${styles[`variant-${variant}`]} ${className ?? ''}`}
      {...props}
    />
  )
}

export { Badge }
