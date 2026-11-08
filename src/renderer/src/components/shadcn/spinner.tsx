import styles from '@/css/spinner.module.css'

import { Loader2Icon } from "lucide-react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon
      role="status"
      aria-label="Loading"
      className={`${styles.spinner} ${className ?? ''}`}
      {...props}
    />
  )
}

export { Spinner }
