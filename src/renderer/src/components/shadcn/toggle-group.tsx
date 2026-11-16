import styles from '@/css/toggle-group.module.css'
import type { ComponentProps } from "react"

import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

function ToggleGroup({
  className,
  ...props
}: ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={`${styles.group} ${className ?? ''}`}
      {...props}
    />
  )
}

function ToggleGroupItem({
  className,
  ...props
}: ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={`${styles.item} ${className ?? ''}`}
      {...props}
    />
  )
}

export { ToggleGroup, ToggleGroupItem }
