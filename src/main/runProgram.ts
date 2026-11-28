import { execFile } from 'node:child_process'

/** Runs a program and gives back what it printed; throws with what it said on failure. */
export type Run = (command: string, args: string[]) => Promise<string>

export const runProgram: Run = (command, args) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { timeout: 10_000, maxBuffer: 32 * 2 ** 20 }, (error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)))
  )
