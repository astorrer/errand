// The part of Rakazo's public API (/api/v1) the relay uses.
// Pure fetch, so the fake in fake.ts can stand in for it anywhere.

import type { Bot, TaskStatus } from './types.ts'

export interface RakazoTask {
  id: string
  bot_id: string
  status: TaskStatus
  output: string
  question: string | null
  error: string | null
  created_at: string
  updated_at: string
}

export interface RakazoApi {
  listBots(): Promise<Bot[]>
  createTask(bot: string, input: string): Promise<RakazoTask>
  getTask(id: string): Promise<RakazoTask>
  // A follow-up to an ended task starts a new task, which is returned.
  sendMessage(id: string, input: string): Promise<RakazoTask>
  // Calls onTask with each update until the task settles, the stream ends, or
  // the signal aborts. Resolves when the stream ends.
  watch(id: string, onTask: (t: RakazoTask) => void, signal: AbortSignal): Promise<void>
}

export class RakazoError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// What each Rakazo status means for someone wearing glasses.
export function friendlyError(status: number, message: string): string {
  switch (status) {
    case 401: return 'Rakazo rejected the relay\'s API key.'
    case 403: return message || 'Rakazo refused: the bot\'s Space may be paused.'
    case 404: return message || 'Rakazo can\'t find that bot or task.'
    case 409: return 'That bot is busy with another task. Try again when it\'s done.'
    case 429: return 'Too many requests to Rakazo. Wait a minute and try again.'
    default: return message || `Rakazo returned HTTP ${status}.`
  }
}

export interface HttpRakazoOptions {
  url: string // Rakazo's origin, e.g. http://api:3100 or https://rakazo.example.ts.net
  apiKey: string
  timeoutMs?: number
}

export class HttpRakazo implements RakazoApi {
  private base: string
  private apiKey: string
  private timeoutMs: number

  constructor(o: HttpRakazoOptions) {
    this.base = o.url.replace(/\/+$/, '') + '/api/v1'
    this.apiKey = o.apiKey
    this.timeoutMs = o.timeoutMs ?? 15_000
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetch(this.base + path, {
        method,
        headers: { Authorization: `Bearer ${this.apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (e) {
      throw new RakazoError(0, `Can't reach Rakazo at ${this.base}: ${(e as Error).message}`)
    }
    const text = await res.text()
    let data: unknown
    try { data = text ? JSON.parse(text) : undefined } catch { data = undefined }
    if (!res.ok) {
      const err = (data as { error?: { message?: string } | string })?.error
      const message = typeof err === 'string' ? err : err?.message ?? ''
      throw new RakazoError(res.status, friendlyError(res.status, message))
    }
    return data as T
  }

  async listBots(): Promise<Bot[]> {
    const r = await this.call<{ data: { id: string; name?: string; owned_by?: string }[] }>('GET', '/models')
    return r.data.map(m => ({ id: m.id, name: m.name || m.id, space: m.owned_by }))
  }

  createTask(bot: string, input: string) {
    return this.call<RakazoTask>('POST', '/tasks', { bot, input })
  }

  getTask(id: string) {
    return this.call<RakazoTask>('GET', `/tasks/${encodeURIComponent(id)}`)
  }

  sendMessage(id: string, input: string) {
    return this.call<RakazoTask>('POST', `/tasks/${encodeURIComponent(id)}/messages`, { input })
  }

  async watch(id: string, onTask: (t: RakazoTask) => void, signal: AbortSignal): Promise<void> {
    let res: Response
    try {
      res = await fetch(`${this.base}/tasks/${encodeURIComponent(id)}/events`, {
        headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'text/event-stream' },
        signal,
      })
    } catch (e) {
      if (signal.aborted) return
      throw new RakazoError(0, `Can't reach Rakazo: ${(e as Error).message}`)
    }
    if (!res.ok || !res.body) {
      throw new RakazoError(res.status, friendlyError(res.status, await res.text().catch(() => '')))
    }
    try {
      await readSse(res.body, (event, data) => {
        if (event !== 'task') return
        try { onTask(JSON.parse(data) as RakazoTask) } catch { /* ignore a malformed event */ }
      })
    } catch (e) {
      if (!signal.aborted) throw e
    }
  }
}

// Minimal server-sent events reader: calls onEvent(event, data) per event.
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (event: string, data: string) => void) {
  const decoder = new TextDecoder()
  let buffer = ''
  let event = 'message'
  let data: string[] = []
  const line = (l: string) => {
    if (l === '') {
      if (data.length) onEvent(event, data.join('\n'))
      event = 'message'
      data = []
    } else if (l.startsWith('event:')) {
      event = l.slice(6).trim()
    } else if (l.startsWith('data:')) {
      data.push(l.slice(5).replace(/^ /, ''))
    }
  }
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true })
    let i: number
    while ((i = buffer.indexOf('\n')) >= 0) {
      line(buffer.slice(0, i).replace(/\r$/, ''))
      buffer = buffer.slice(i + 1)
    }
  }
  if (buffer) line(buffer)
  line('')
}
