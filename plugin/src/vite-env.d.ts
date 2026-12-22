/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_RELAY_URL?: string
  readonly VITE_RELAY_TOKEN?: string
}

declare const __APP_VERSION__: string
