import { useId, type ComponentProps } from 'react'
import { Input } from './shadcn/input'
import styles from '../css/LabeledInput.module.css'

export function LabeledInput({ label, error, ...input }: ComponentProps<'input'> & { label: string; error?: string }) {
  const errorId = useId()
  return (
    <div className={styles.field}>
      <label>
        {label}
        <Input aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} {...input} />
      </label>
      {error && (
        <p id={errorId} role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  )
}
