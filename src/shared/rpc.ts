// The messages between the main process and the window (Electrobun RPC). The window calls the main
// process's handlers by channel name (see main/handlers.ts); the main process sends events (menu clicks, import progress, …) by name. Values cross in the wire format (wire.ts).

/** A request from the window to the main process. */
export interface CallRequest {
  channel: string
  args: unknown[]
}

/** The answer: the handler's result, or the message of the error it threw. */
export type CallResponse = { ok: true; value: unknown } | { ok: false; error: string }

/** An event from the main process to the window. */
export interface EventMessage {
  name: string
  payload?: unknown
}

/** Long enough for file dialogs, imports and AI calls, which wait for the user or the network. */
export const MAX_REQUEST_TIME = 24 * 60 * 60 * 1000
