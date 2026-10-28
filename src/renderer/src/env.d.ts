/// <reference types="vite/client" />
import type { BrainSpaceApi } from '../../shared/api'

declare global {
  interface Window {
    api: BrainSpaceApi
  }
}
