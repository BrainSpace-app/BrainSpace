import { useState } from 'react'
import { Button } from './shadcn/button'

export function RestartToUpdate() {
  const [restarting, setRestarting] = useState(false)

  const restart = () => {
    setRestarting(true)
    window.api.installUpdate().catch(() => setRestarting(false))
  }

  return (
    <Button size="sm" disabled={restarting} onClick={restart}>
      {restarting ? 'Restarting…' : 'Restart and update'}
    </Button>
  )
}
