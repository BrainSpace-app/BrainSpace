import { CircleAlert } from 'lucide-react'
import styles from '../css/ErrorScreen.module.css'
import { errorMessage } from '../util'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'

export function ErrorScreen({ error }: { error: unknown }) {
  return (
    <main className={styles.screen}>
      <div className={styles.content}>
        <h1>Something went wrong</h1>
        <p className={styles.lead}>BrainSpace cannot continue because of this error. Reload the window to try again.</p>
        <Alert variant="destructive" className={styles.alert}>
          <CircleAlert />
          <AlertDescription className={styles.message}>{errorMessage(error)}</AlertDescription>
        </Alert>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    </main>
  )
}
