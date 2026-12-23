export const MESSAGE_ERRORS = [
  'error draining queued host message:',
  'error decoding queued host message batch:',
  'error sending message to host:',
  'error in internalBridgeHandler:'
]

type LogError = (...values: unknown[]) => void

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function withoutMessage(error: unknown): string {
  if (!isRecord(error)) return 'Error'
  const name = typeof error.name === 'string' ? error.name : 'Error'
  const frames = typeof error.stack === 'string' ? error.stack.split('\n').filter((line) => /^\s*at .*:\d+/.test(line)) : []
  return [name, ...frames].join('\n')
}

function withoutContents(value: unknown): unknown {
  if (value instanceof Error || !isRecord(value) || !('error' in value)) return withoutMessage(value)
  return { ...(typeof value.webviewId === 'number' && { webviewId: value.webviewId }), error: withoutMessage(value.error) }
}

export function hidingMessageContents(log: LogError): LogError {
  return (...values) => {
    const [label, ...details] = values
    if (typeof label === 'string' && MESSAGE_ERRORS.includes(label.trim())) log(label, ...details.map(withoutContents))
    else log(...values)
  }
}
