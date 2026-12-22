// The relay's HTTP API, shared with the glasses app.
// Every response carries `version`. Changes stay backward compatible, so the
// relay and the app can be updated in either order.

export const API_VERSION = 1

export type TaskStatus = 'working' | 'needs_input' | 'completed' | 'failed' | 'cancelled'

export const SETTLED: readonly TaskStatus[] = ['completed', 'failed', 'cancelled']
export const isSettled = (s: TaskStatus) => SETTLED.includes(s)

export interface Bot {
  id: string
  name: string
  space?: string // the bot's Space in Rakazo
}

// A task as the app sees it: Rakazo's task plus what was asked, with the
// bot's Markdown turned into plain text for the display.
export interface TaskView {
  id: string
  botId: string
  botName: string
  input: string // what was sent
  status: TaskStatus
  output: string // plain text
  question: string | null // what the bot is asking, when status is needs_input
  error: string | null
  createdAt: string
  updatedAt: string
}

export interface StatusResponse {
  version: number
  rakazo: 'ok' | 'unauthorized' | 'unreachable'
  message?: string
  speech: boolean // whether /v1/transcribe is configured
  mock?: string // mock scenario, when running with fake data
}

export interface BotsResponse { version: number; bots: Bot[] }
export interface TasksResponse { version: number; tasks: TaskView[] }
export interface TaskResponse { version: number; task: TaskView }
export interface TranscribeResponse { version: number; text: string }
export interface ErrorResponse { error: string; message: string }

// Audio the app uploads to /v1/transcribe: the glasses microphone's format.
export const PCM = { sampleRate: 16000, channels: 1, bitsPerSample: 16 } as const
export const MAX_AUDIO_SECONDS = 90
export const MAX_AUDIO_BYTES = MAX_AUDIO_SECONDS * PCM.sampleRate * 2
