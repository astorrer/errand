import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// The app version shown on the phone page comes from app.json, which is what
// Even Hub reads.
const { version } = JSON.parse(readFileSync(new URL('./app.json', import.meta.url), 'utf8'))

export default defineConfig({
  server: { host: true, port: 5173, fs: { allow: ['..'] } },
  build: { target: 'esnext' },
  define: { __APP_VERSION__: JSON.stringify(version) },
})
