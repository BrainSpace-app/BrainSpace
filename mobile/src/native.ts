import { registerPlugin } from '@capacitor/core'

// The app's own Capacitor plug-in (mobile/android/…/BrainSpaceNativePlugin.java, mobile/ios/App/App/BrainSpaceNative.swift): what
// the sync needs from the system and Capacitor's plug-ins do not offer. Bytes travel as base64.

export interface BrainSpaceNative {
  /** The system's folder picker; `root` is kept to open the folder again after a restart. */
  pickFolder(): Promise<{ root?: string; name?: string }>
  /** The names in the folder at `path` inside `root`, without hidden ones; none when it does not exist. */
  list(options: { root: string; path: string }): Promise<{ names: string[] }>
  read(options: { root: string; path: string }): Promise<{ data: string | null }>
  /** Writes through a temporary file; `written` is false when the file exists and `replace` is not set. */
  write(options: { root: string; path: string; data: string; replace: boolean }): Promise<{ written: boolean }>
  remove(options: { root: string; path: string }): Promise<void>
  folderExists(options: { root: string; path: string }): Promise<{ exists: boolean }>
  makeFolder(options: { root: string; path: string }): Promise<void>
  /** HTTP with any method (WebDAV's PROPFIND, MKCOL), not held to the WebView's CORS. */
  http(options: { url: string; method: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; body: string }>
  /** Secrets in the Android Keystore or the iOS Keychain. */
  secretGet(options: { name: string }): Promise<{ value: string | null }>
  secretSet(options: { name: string; value: string }): Promise<void>
  secretDelete(options: { name: string }): Promise<void>
}

export const native = registerPlugin<BrainSpaceNative>('BrainSpaceNative')
