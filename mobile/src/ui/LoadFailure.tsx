import { CircleAlert } from 'lucide-react'
import { Alert, AlertDescription } from '../../../src/renderer/src/components/shadcn/alert'
import { Button } from '../../../src/renderer/src/components/shadcn/button'
import { Page } from './parts'
import styles from './css/LoadFailure.module.css'

export function LoadFailure({ message }: { message: string }) {
  return (
    <Page title="BrainSpace">
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription className={styles.message}>{message}</AlertDescription>
      </Alert>
      <Button className={styles.retry} onClick={() => window.location.reload()}>
        Try again
      </Button>
    </Page>
  )
}
