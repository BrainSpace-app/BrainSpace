import styles from '@/css/alert.module.css'
import * as React from "react"

type AlertStyleProps = { variant?: "default" | "destructive" }

function Alert({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & AlertStyleProps) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={`${styles.alert} ${styles[`variant-${variant ?? "default"}`]} ${className ?? ''}`}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={`${styles.alertDescription} ${className ?? ''}`}
      {...props}
    />
  )
}

export {
  Alert,
  AlertDescription,
}
