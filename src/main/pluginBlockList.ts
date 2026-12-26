import { isBlockList, type BlockedPlugin } from '../shared/pluginBlockList'

const BLOCK_LIST_URL = 'https://raw.githubusercontent.com/BrainSpace-labs/plugin-registry/main/blocked.json'
const BLOCK_LIST_TIMEOUT_MS = 10_000

export async function loadBlockList(url = BLOCK_LIST_URL, fetchFile: typeof fetch = fetch): Promise<BlockedPlugin[]> {
  const response = await fetchFile(url, { signal: AbortSignal.timeout(BLOCK_LIST_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`The block list could not be loaded (HTTP ${response.status})`)
  const list: unknown = await response.json()
  if (!isBlockList(list)) throw new Error('The block list has an unknown format')
  return list
}
