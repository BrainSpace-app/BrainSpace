import { Eye, EyeOff } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import styles from '../css/PasswordInput.module.css'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'

/** A password field with a button that shows what was typed. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [shown, setShown] = useState(false)
  const label = shown ? 'Hide password' : 'Show password'
  return (
    <div className={`${styles.field} ${className ?? ''}`}>
      <Input {...props} type={shown ? 'text' : 'password'} className={styles.input} autoComplete="off" spellCheck={false} />
      <Button type="button" variant="ghost" size="icon-sm" className={styles.toggle} aria-label={label} title={label} aria-pressed={shown} onClick={() => setShown(!shown)}>
        {shown ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  )
}
