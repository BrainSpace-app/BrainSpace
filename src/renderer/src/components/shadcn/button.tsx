import styles from '@/css/button.module.css'
import type { ComponentProps } from "react"

type ButtonStyleProps = { variant?: "default" | "destructive" | "outline" | "ghost" | "link"; size?: "default" | "xs" | "sm" | "lg" | "icon" | "icon-xs" | "icon-sm" }

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ComponentProps<"button"> &
  ButtonStyleProps) {
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={`${styles.button} ${styles[`variant-${variant}`]} ${styles[`size-${size}`]} ${className ?? ''}`}
      {...props}
    />
  )
}

export { Button }
