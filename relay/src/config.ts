import type { SpeechConfig } from './speech.ts'

export interface RelayConfig {
  host: string
  port: number
  relayToken?: string
  allowedOrigins: string[] // ["*"] allows any origin
  dataDir?: string // where tasks.json is kept; unset keeps tasks in memory only
  mock: boolean
  mockScenario: string
  mockSpeed: number
  rakazo?: { url: string; apiKey: string }
  speech?: SpeechConfig
}

const bool = (v?: string) => v === '1' || v?.toLowerCase() === 'true'

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const mock = bool(env.MOCK)
  const cfg: RelayConfig = {
    host: env.HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? 8790),
    relayToken: env.RELAY_TOKEN || undefined,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '*').split(',').map(s => s.trim()).filter(Boolean),
    dataDir: env.DATA_DIR || undefined,
    mock,
    mockScenario: env.MOCK_SCENARIO || 'normal',
    mockSpeed: Number(env.MOCK_SPEED ?? 1),
  }
  if (!mock) {
    const missing = ['RAKAZO_URL', 'RAKAZO_API_KEY'].filter(k => !env[k])
    if (missing.length) throw new Error(`Missing ${missing.join(', ')}. Set them, or run with MOCK=1 to use fake bots.`)
    cfg.rakazo = { url: env.RAKAZO_URL!, apiKey: env.RAKAZO_API_KEY! }
  }
  if (env.SPEECH_URL) {
    cfg.speech = {
      url: env.SPEECH_URL,
      apiKey: env.SPEECH_API_KEY || undefined,
      model: env.SPEECH_MODEL || 'whisper-1',
      language: env.SPEECH_LANGUAGE || undefined,
      prompt: env.SPEECH_PROMPT || undefined,
    }
  }
  return cfg
}
