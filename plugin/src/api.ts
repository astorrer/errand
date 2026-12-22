// Talking to the relay. The demo implements the same Backend without one.

import {
  API_VERSION,
  type Bot, type BotsResponse, type StatusResponse, type TaskResponse, type TaskView, type TasksResponse, type TranscribeResponse,
} from '../../relay/src/types.ts'

export interface RelaySettings {
  url: string // e.g. https://rakazo.tail1234.ts.net/errand
  token: string
}

// Context the demo uses to pick a believable transcript.
export interface VoiceHint { botId: string; answering: boolean }

export interface Backend {
  status(): Promise<StatusResponse>
  bots(): Promise<Bot[]>
  tasks(): Promise<TaskView[]>
  // Waits up to waitSec for the task to change from `after` (its updatedAt).
  task(id: string, after?: string, waitSec?: number): Promise<TaskView>
  create(botId: string, input: string): Promise<TaskView>
  reply(taskId: string, input: string): Promise<TaskView>
  transcribe(pcm: Uint8Array, hint: VoiceHint): Promise<string>
}

export class RelayError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export class RelayBackend implements Backend {
  private s: RelaySettings
  constructor(s: RelaySettings) {
    this.s = s
  }

  private async call<T extends { version: number }>(method: string, path: string, body?: unknown, timeoutMs = 10_000): Promise<T> {
    if (!this.s.url) throw new RelayError(0, 'setup', 'No relay URL set. Open Errand on your phone to set it up.')
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const raw = body instanceof Uint8Array
      const res = await fetch(`${this.s.url}${path}`, {
        method,
        headers: {
          ...(this.s.token ? { Authorization: `Bearer ${this.s.token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
        },
        body: raw ? (body as BodyInit) : body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401 && data.error === 'unauthorized') throw new RelayError(401, 'token', 'The relay rejected the token.')
      if (!res.ok) throw new RelayError(res.status, data.error ?? 'http', data.message ?? `The relay returned HTTP ${res.status}.`)
      if (data.version !== API_VERSION) throw new RelayError(0, 'version', `This relay speaks version ${data.version} of the API. Update the app or the relay.`)
      return data as T
    } catch (e) {
      if (e instanceof RelayError) throw e
      if ((e as Error).name === 'AbortError') throw new RelayError(0, 'timeout', 'The relay timed out. Is Tailscale on?')
      throw new RelayError(0, 'network', 'Network error. Is Tailscale on, and is the relay URL right?')
    } finally {
      clearTimeout(timer)
    }
  }

  status() { return this.call<StatusResponse>('GET', '/v1/status') }
  async bots() { return (await this.call<BotsResponse>('GET', '/v1/bots')).bots }
  async tasks() { return (await this.call<TasksResponse>('GET', '/v1/tasks')).tasks }

  async task(id: string, after?: string, waitSec = 0) {
    const q = new URLSearchParams()
    if (after) q.set('after', after)
    if (waitSec) q.set('wait', String(waitSec))
    const qs = q.toString()
    const path = `/v1/tasks/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`
    return (await this.call<TaskResponse>('GET', path, undefined, (waitSec + 10) * 1000)).task
  }

  async create(botId: string, input: string) {
    return (await this.call<TaskResponse>('POST', '/v1/tasks', { bot: botId, input }, 30_000)).task
  }

  async reply(taskId: string, input: string) {
    return (await this.call<TaskResponse>('POST', `/v1/tasks/${encodeURIComponent(taskId)}/messages`, { input }, 30_000)).task
  }

  async transcribe(pcm: Uint8Array) {
    return (await this.call<TranscribeResponse>('POST', '/v1/transcribe', pcm, 60_000)).text
  }
}
