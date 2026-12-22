import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, type RelayConfig } from './config.ts'
import { FakeRakazo, SCENARIOS, scenarioNames } from './fake.ts'
import { HttpRakazo, RakazoError, type RakazoApi } from './rakazo.ts'
import { SpeechError, isNoise, transcribe } from './speech.ts'
import { TaskStore, type Tracked } from './tasks.ts'
import { API_VERSION, MAX_AUDIO_BYTES, type StatusResponse } from './types.ts'

const MAX_JSON_BYTES = 64 * 1024
const MAX_INPUT_CHARS = 20_000
const MAX_WAIT_SEC = 25

export interface Relay {
  server: http.Server
  store: TaskStore
  api: RakazoApi
}

function fileStore(dir: string) {
  const file = join(dir, 'tasks.json')
  return {
    load: (): Tracked[] => {
      try { return JSON.parse(readFileSync(file, 'utf8')).tasks ?? [] } catch { return [] }
    },
    save: (tasks: Tracked[]) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, tasks }), { mode: 0o600 })
      renameSync(`${file}.tmp`, file)
    },
  }
}

function tokenOk(header: string | undefined, expected: string): boolean {
  const got = Buffer.from(header?.replace(/^Bearer\s+/i, '') ?? '')
  const want = Buffer.from(expected)
  return got.length === want.length && timingSafeEqual(got, want)
}

class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function fromRakazo(e: RakazoError): HttpError {
  if (e.status === 0) return new HttpError(502, 'rakazo_unreachable', e.message)
  // Not 401: that would read as "the relay rejected your token".
  if (e.status === 401) return new HttpError(502, 'rakazo_unauthorized', e.message)
  if ([400, 403, 404, 409, 422, 429].includes(e.status)) return new HttpError(e.status, `rakazo_${e.status}`, e.message)
  return new HttpError(502, 'rakazo_error', e.message)
}

async function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > limit) throw new HttpError(413, 'too_large', `Request body over ${limit} bytes.`)
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const body = await readBody(req, MAX_JSON_BYTES)
  try {
    const v = JSON.parse(body.toString('utf8') || '{}')
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch { /* fall through */ }
  throw new HttpError(400, 'bad_json', 'Expected a JSON object.')
}

function text(v: unknown, field: string): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) throw new HttpError(400, 'missing_field', `"${field}" is required.`)
  if (s.length > MAX_INPUT_CHARS) throw new HttpError(400, 'too_long', `"${field}" is over ${MAX_INPUT_CHARS} characters.`)
  return s
}

// In mock mode: silence transcribes to nothing, anything else to a fixed question.
function mockTranscript(pcm: Uint8Array): string {
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2))
  let sum = 0
  for (const s of samples) sum += s * s
  const rms = Math.sqrt(sum / Math.max(1, samples.length))
  return rms < 200 ? '' : "What's on my calendar today?"
}

export function createRelay(cfg: RelayConfig, api?: RakazoApi): Relay {
  const fake = !api && cfg.mock ? new FakeRakazo({ scenario: cfg.mockScenario, speed: cfg.mockSpeed }) : undefined
  api ??= fake ?? new HttpRakazo(cfg.rakazo!)
  const persisted = cfg.dataDir ? fileStore(cfg.dataDir) : undefined
  const store = new TaskStore(api, { ...persisted, log: m => console.warn(`[relay] ${m}`) })
  const speechOn = () => !!cfg.speech || cfg.mock

  const routes = async (req: http.IncomingMessage, path: string, query: URLSearchParams): Promise<unknown> => {
    const method = req.method ?? 'GET'

    if (method === 'GET' && path === '/v1/status') {
      const out: StatusResponse = { version: API_VERSION, rakazo: 'ok', speech: speechOn(), ...(cfg.mock ? { mock: fake?.scenario ?? 'custom' } : {}) }
      try {
        await store.listBots(15_000)
      } catch (e) {
        const status = e instanceof RakazoError ? e.status : 0
        out.rakazo = status === 401 ? 'unauthorized' : 'unreachable'
        out.message = (e as Error).message
      }
      return out
    }
    if (method === 'GET' && path === '/v1/bots') {
      return { version: API_VERSION, bots: await store.listBots() }
    }
    if (method === 'GET' && path === '/v1/tasks') {
      return { version: API_VERSION, tasks: store.list() }
    }
    if (method === 'POST' && path === '/v1/tasks') {
      const body = await readJson(req)
      const task = await store.create(text(body.bot, 'bot'), text(body.input, 'input'))
      return { version: API_VERSION, task }
    }
    let m = path.match(/^\/v1\/tasks\/([\w-]{1,100})$/)
    if (method === 'GET' && m) {
      const wait = Math.min(MAX_WAIT_SEC, Math.max(0, Number(query.get('wait') ?? 0) || 0))
      const task = await store.wait(m[1], query.get('after') ?? undefined, wait * 1000)
      if (!task) throw new HttpError(404, 'not_found', 'Errand doesn\'t know that task. It may have been cleared.')
      return { version: API_VERSION, task }
    }
    m = path.match(/^\/v1\/tasks\/([\w-]{1,100})\/messages$/)
    if (method === 'POST' && m) {
      const body = await readJson(req)
      return { version: API_VERSION, task: await store.message(m[1], text(body.input, 'input')) }
    }
    if (method === 'POST' && path === '/v1/transcribe') {
      if (!speechOn()) throw new HttpError(501, 'speech_off', 'Voice is off: the relay has no speech server set up.')
      const audio = await readBody(req, MAX_AUDIO_BYTES)
      if (audio.length < 3200) return { version: API_VERSION, text: '' } // under 0.1s
      const pcm = new Uint8Array(audio.buffer, audio.byteOffset, audio.length - (audio.length % 2))
      let out: string
      if (cfg.speech) {
        // Bot names as a vocabulary hint, unless SPEECH_PROMPT sets one.
        const prompt = cfg.speech.prompt ?? await store.listBots().then(bs => bs.map(x => x.name).join(', '), () => undefined)
        try {
          out = await transcribe(pcm, { ...cfg.speech, prompt })
        } catch (e) {
          if (e instanceof SpeechError) throw new HttpError(502, 'speech_error', e.message)
          throw e
        }
      } else {
        out = mockTranscript(pcm)
      }
      return { version: API_VERSION, text: isNoise(out) ? '' : out }
    }
    if (fake && method === 'GET' && path === '/mock/scenario') {
      return { current: fake.scenario, scenarios: SCENARIOS }
    }
    m = path.match(/^\/mock\/scenario\/([a-z-]+)$/)
    if (fake && method === 'PUT' && m) {
      try { fake.setScenario(m[1]) } catch (e) { throw new HttpError(400, 'unknown_scenario', (e as Error).message) }
      console.log(`[relay] mock scenario -> ${m[1]}`)
      return { current: m[1] }
    }
    throw new HttpError(404, 'not_found', 'No such endpoint.')
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin
    if (cfg.allowedOrigins.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', '*')
    } else if (origin && cfg.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
    res.setHeader('Access-Control-Max-Age', '600')
    const send = (status: number, body: unknown) => {
      if (res.headersSent) return
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://relay')
    // `tailscale serve --set-path /errand` may pass the prefix through.
    const path = url.pathname.replace(/^\/errand(?=\/|$)/, '') || '/'

    if (req.method === 'GET' && path === '/health') {
      send(200, { ok: true, mock: cfg.mock })
      return
    }
    if (cfg.relayToken && !tokenOk(req.headers.authorization, cfg.relayToken)) {
      send(401, { error: 'unauthorized', message: 'The relay rejected the token.' })
      return
    }
    try {
      send(200, await routes(req, path, url.searchParams))
    } catch (e) {
      const err = e instanceof HttpError ? e : e instanceof RakazoError ? fromRakazo(e) : undefined
      if (!err) console.error(`[relay] ${req.method} ${path} failed:`, e)
      else if (err.status >= 500) console.warn(`[relay] ${req.method} ${path}: ${err.message}`)
      send(err?.status ?? 500, { error: err?.code ?? 'internal', message: err?.message ?? 'The relay hit an error. See its log.' })
    }
  })
  server.on('close', () => store.close())
  return { server, store, api }
}

if (import.meta.main) {
  const cfg = loadConfig()
  const { server } = createRelay(cfg)
  server.listen(cfg.port, cfg.host, () => {
    const target = cfg.mock ? `fake bots (scenario: ${cfg.mockScenario})` : cfg.rakazo!.url
    console.log(`[relay] listening on http://${cfg.host}:${cfg.port} -> ${target}`)
    console.log(`[relay] voice: ${cfg.speech ? `${cfg.speech.url} (${cfg.speech.model})` : cfg.mock ? 'mock' : 'off (no SPEECH_URL)'}`)
    if (cfg.mock) console.log(`[relay] switch scenarios: curl -X PUT http://${cfg.host}:${cfg.port}/mock/scenario/<name>  (${scenarioNames().join(', ')})`)
    if (!cfg.relayToken) console.log('[relay] RELAY_TOKEN not set: anyone who can reach this port can use your bots')
  })
  const stop = () => {
    server.close(() => process.exit(0))
    server.closeAllConnections() // don't wait out open long-polls
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
