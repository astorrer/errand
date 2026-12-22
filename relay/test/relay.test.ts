import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { loadConfig, type RelayConfig } from '../src/config.ts'
import { FakeRakazo } from '../src/fake.ts'
import { HttpRakazo, RakazoError, readSse, type RakazoTask } from '../src/rakazo.ts'
import { createRelay } from '../src/server.ts'
import { isNoise, transcribe, wav } from '../src/speech.ts'
import { TaskStore } from '../src/tasks.ts'
import { plainText } from '../src/text.ts'
import type { TaskView } from '../src/types.ts'

const SPEED = 0.002 // fake bots run 500x faster

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function until<T>(fn: () => T | undefined | false, ms = 3000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise(r => setTimeout(r, 5))
  }
}

// ---------- text ----------

test('plainText strips Markdown for the display', () => {
  const md = '## Plan\n\n**Bold** and *italic* and `code` and [a link](https://x.y).\n\n- one\n* two\n\n```js\nlet x = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quoted\n\n---\n'
  assert.equal(plainText(md), 'Plan\n\nBold and italic and code and a link.\n\n- one\n- two\n\n[code on your phone]\n\na  b\n1  2\n\nquoted')
  assert.equal(plainText('snake_case_name and 2*3*4'), 'snake_case_name and 2*3*4')
})

// ---------- SSE and WAV ----------

test('readSse handles events split across chunks', async () => {
  const parts = ['event: task\nda', 'ta: {"a":1}\n\n', 'event: task\r\ndata: {"a":2}\r\n\r\n: comment\n\n', 'data: tail']
  const body = new ReadableStream<Uint8Array>({
    start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close() },
  })
  const got: string[] = []
  await readSse(body, (e, d) => got.push(`${e}:${d}`))
  assert.deepEqual(got, ['task:{"a":1}', 'task:{"a":2}', 'message:tail'])
})

test('wav wraps 16 kHz mono PCM', () => {
  const w = wav(new Uint8Array(3200))
  const v = new DataView(w.buffer)
  assert.equal(new TextDecoder().decode(w.slice(0, 4)), 'RIFF')
  assert.equal(v.getUint32(24, true), 16000)
  assert.equal(v.getUint32(28, true), 32000)
  assert.equal(v.getUint32(40, true), 3200)
  assert.equal(w.length, 3244)
  assert.ok(isNoise('') && isNoise(' Thank you for watching. ') && isNoise('[BLANK_AUDIO]'))
  assert.ok(!isNoise('Thank you') && !isNoise('Remind me at six'))
})

// ---------- Rakazo client against a pretend Rakazo HTTP server ----------

test('HttpRakazo calls /api/v1 with the key and follows the event stream', async () => {
  const seen: string[] = []
  const task = (status: string, output: string): RakazoTask => ({
    id: 't1', bot_id: 'b1', status: status as RakazoTask['status'], output, question: null, error: null,
    created_at: '2026-12-22T00:00:00.000Z', updated_at: `2026-12-22T00:00:0${output.length}.000Z`,
  })
  const fake = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization}`)
    if (req.url === '/api/v1/models') return res.end(JSON.stringify({ object: 'list', data: [{ id: 'b1', name: 'Glasses', owned_by: 'Personal' }] }))
    if (req.url === '/api/v1/tasks' && req.method === 'POST') return res.end(JSON.stringify(task('working', '')))
    if (req.url === '/api/v1/tasks/t1/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`event: task\ndata: ${JSON.stringify(task('working', 'Hi'))}\n\n`)
      res.end(`event: task\ndata: ${JSON.stringify(task('completed', 'Hi there'))}\n\n`)
      return
    }
    if (req.url === '/api/v1/tasks/missing') {
      res.writeHead(404)
      return res.end(JSON.stringify({ error: { message: 'Task not found', status: 404 } }))
    }
    res.writeHead(500).end()
  })
  const url = await listen(fake)
  try {
    const api = new HttpRakazo({ url: url + '/', apiKey: 'k' })
    assert.deepEqual(await api.listBots(), [{ id: 'b1', name: 'Glasses', space: 'Personal' }])
    assert.equal((await api.createTask('b1', 'hello')).status, 'working')
    const updates: string[] = []
    await api.watch('t1', t => updates.push(`${t.status}:${t.output}`), new AbortController().signal)
    assert.deepEqual(updates, ['working:Hi', 'completed:Hi there'])
    await assert.rejects(api.getTask('missing'), (e: RakazoError) => e.status === 404 && e.message === 'Task not found')
    assert.ok(seen.every(s => s.endsWith('Bearer k')))
  } finally {
    fake.close()
  }
})

// ---------- task store ----------

test('a task streams to completion and long-polls wake on each change', async () => {
  const store = new TaskStore(new FakeRakazo({ speed: SPEED }))
  const t = await store.create('Glasses', 'What is the weather?')
  assert.equal(t.botName, 'Glasses')
  assert.equal(t.status, 'working')
  let last: TaskView = t
  const seen = new Set<string>()
  while (last.status === 'working') {
    last = (await store.wait(t.id, last.updatedAt, 2000))!
    seen.add(last.output)
  }
  assert.equal(last.status, 'completed')
  assert.equal(last.output, 'Light rain after 3pm, 9 degrees. Take a jacket.')
  assert.ok(seen.size > 2, 'saw partial output while it streamed')
  assert.deepEqual(store.list().map(x => x.id), [t.id])
  store.close()
})

test('a question is answered on the same task; a follow-up starts a new one', async () => {
  const store = new TaskStore(new FakeRakazo({ speed: SPEED }))
  const t = await store.create('bot_ops', 'Check web-1')
  const asked = await until(() => store.get(t.id)?.status === 'needs_input' && store.get(t.id))
  assert.match(asked.question!, /restart nginx/)
  const answered = await store.message(t.id, 'Yes, go ahead')
  assert.equal(answered.id, t.id)
  assert.equal(answered.input, 'Check web-1\n> Yes, go ahead')
  const done = await until(() => store.get(t.id)?.status === 'completed' && store.get(t.id))
  assert.match(done.output, /back up/)

  const next = await store.message(t.id, 'Thanks. Check it again in an hour.')
  assert.notEqual(next.id, t.id)
  assert.equal(next.botName, 'Homelab Ops')
  assert.deepEqual(store.list().map(x => x.id), [next.id, t.id])
  store.close()
})

test('tasks persist through the save/load callbacks', async () => {
  let saved: unknown[] = []
  const api = new FakeRakazo({ speed: SPEED })
  const a = new TaskStore(api, { save: t => { saved = structuredClone(t) } })
  const t = await a.create('Writer', 'draft a note')
  await until(() => a.get(t.id)?.status === 'completed')
  a.close()
  const b = new TaskStore(api, { load: () => saved as never })
  assert.equal(b.get(t.id)?.status, 'completed')
  assert.match(b.get(t.id)!.output, /^Here's a draft:/)
  b.close()
})

test('a busy bot is refused with 409', async () => {
  const store = new TaskStore(new FakeRakazo({ speed: SPEED }))
  await store.create('Researcher', 'one')
  await assert.rejects(store.create('Researcher', 'two'), (e: RakazoError) => e.status === 409)
  store.close()
})

// ---------- HTTP server ----------

const cfgFor = (extra: Partial<RelayConfig> = {}): RelayConfig => ({
  ...loadConfig({ MOCK: '1', RELAY_TOKEN: 'secret', MOCK_SPEED: String(SPEED) }), ...extra,
})

async function relay(cfg: RelayConfig, api?: FakeRakazo) {
  const r = createRelay(cfg, api)
  const url = await listen(r.server)
  const call = async (method: string, path: string, body?: unknown, token = 'secret') => {
    const res = await fetch(url + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}) },
      body: body instanceof Uint8Array ? (body as BodyInit) : body !== undefined ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, body: await res.json(), headers: res.headers }
  }
  return { call, close: () => new Promise<void>(r2 => { r.server.closeAllConnections(); r.server.close(() => r2()) }) }
}

test('the relay needs its token, except for /health, and sends CORS headers', async () => {
  const r = await relay(cfgFor())
  try {
    assert.equal((await r.call('GET', '/health', undefined, '')).status, 200)
    const denied = await r.call('GET', '/v1/bots', undefined, 'wrong')
    assert.equal(denied.status, 401)
    assert.equal(denied.headers.get('access-control-allow-origin'), '*')
    const status = await r.call('GET', '/v1/status')
    assert.deepEqual(status.body, { version: 1, rakazo: 'ok', speech: true, mock: 'normal' })
    // tailscale serve --set-path /errand may keep the prefix.
    assert.equal((await r.call('GET', '/errand/v1/bots')).body.bots.length, 4)
  } finally {
    await r.close()
  }
})

test('create a task, then long-poll it to the end', async () => {
  const r = await relay(cfgFor())
  try {
    const created = await r.call('POST', '/v1/tasks', { bot: 'bot_glasses', input: 'hello' })
    assert.equal(created.status, 200)
    let task = created.body.task as TaskView
    while (task.status === 'working') task = (await r.call('GET', `/v1/tasks/${task.id}?after=${encodeURIComponent(task.updatedAt)}&wait=5`)).body.task
    assert.equal(task.output, 'Hi. What do you need?')
    assert.equal((await r.call('GET', '/v1/tasks')).body.tasks[0].id, task.id)
    assert.equal((await r.call('POST', '/v1/tasks', { bot: 'bot_glasses' })).status, 400)
    assert.equal((await r.call('GET', '/v1/tasks/nope')).status, 404)
  } finally {
    await r.close()
  }
})

test('Rakazo errors keep their meaning without looking like a bad relay token', async () => {
  const api = new FakeRakazo({ speed: SPEED, scenario: 'unauthorized' })
  const r = await relay(cfgFor(), api)
  try {
    const status = await r.call('GET', '/v1/status')
    assert.equal(status.body.rakazo, 'unauthorized')
    const bots = await r.call('GET', '/v1/bots')
    assert.equal(bots.status, 502)
    assert.equal(bots.body.error, 'rakazo_unauthorized')
    api.setScenario('busy')
    assert.equal((await r.call('POST', '/v1/tasks', { bot: 'Glasses', input: 'x' })).status, 409)
    assert.equal((await r.call('PUT', '/mock/scenario/nope')).status, 404) // routes only in the relay's own mock
  } finally {
    await r.close()
  }
})

test('transcribe sends WAV to the speech server and drops noise', async () => {
  const uploads: { model: string; size: number; prompt: string }[] = []
  let reply = 'Remind me to call Sam at six.'
  const speech = http.createServer(async (req, res) => {
    const form = await new Request('http://x', { method: 'POST', headers: req.headers as HeadersInit, body: req as never, duplex: 'half' } as RequestInit).formData()
    const file = form.get('file') as File
    uploads.push({ model: String(form.get('model')), size: file.size, prompt: String(form.get('prompt')) })
    res.end(JSON.stringify({ text: reply }))
  })
  const speechUrl = await listen(speech)
  const r = await relay(cfgFor({ speech: { url: `${speechUrl}/v1`, model: 'whisper-small' } }))
  try {
    const pcm = new Uint8Array(16000 * 2) // one second
    assert.deepEqual((await r.call('POST', '/v1/transcribe', pcm)).body, { version: 1, text: 'Remind me to call Sam at six.' })
    assert.deepEqual(uploads, [{ model: 'whisper-small', size: 44 + pcm.length, prompt: 'Glasses, Researcher, Homelab Ops, Writer' }])
    reply = 'Thanks for watching!'
    assert.equal((await r.call('POST', '/v1/transcribe', pcm)).body.text, '')
    assert.equal((await r.call('POST', '/v1/transcribe', new Uint8Array(100))).body.text, '') // too short to send
    assert.equal(uploads.length, 2)
  } finally {
    await r.close()
    speech.close()
  }
  // With no speech server and no mock, voice is off.
  const off = await relay({ ...cfgFor(), mock: false, speech: undefined }, new FakeRakazo({ speed: SPEED }))
  try {
    assert.equal((await off.call('GET', '/v1/status')).body.speech, false)
    assert.equal((await off.call('POST', '/v1/transcribe', new Uint8Array(32000))).status, 501)
  } finally {
    await off.close()
  }
})

test('the relay keeps tasks in DATA_DIR across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'errand-'))
  const api = new FakeRakazo({ speed: SPEED })
  const a = await relay(cfgFor({ dataDir: dir }), api)
  const id = (await a.call('POST', '/v1/tasks', { bot: 'Writer', input: 'a note' })).body.task.id
  await until(() => readFileSync(join(dir, 'tasks.json'), 'utf8').includes('"completed"'))
  await a.close()
  const b = await relay(cfgFor({ dataDir: dir }), api)
  try {
    assert.equal((await b.call('GET', `/v1/tasks/${id}`)).body.task.status, 'completed')
  } finally {
    await b.close()
  }
})

test('transcribe() reports speech server errors clearly', async () => {
  const speech = http.createServer((_, res) => { res.writeHead(404); res.end(JSON.stringify({ detail: 'Model whisper-1 is not installed' })) })
  const url = await listen(speech)
  try {
    await assert.rejects(transcribe(new Uint8Array(3200), { url, model: 'whisper-1' }), /HTTP 404: Model whisper-1 is not installed/)
  } finally {
    speech.close()
  }
})
