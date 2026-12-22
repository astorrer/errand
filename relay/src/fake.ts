// A pretend Rakazo with scripted bots, for the relay's mock mode, the tests
// and the app's demo. Pure (timers only), so it also runs in the browser.
//
// Bots:
//   Glasses       short answers in a few seconds
//   Researcher    a long Markdown answer that streams in over ~15s (paging)
//   Homelab Ops   asks for approval first (needs_input), then acts
//   Writer        a medium reply
//
// Scenarios change how the whole fake behaves (see SCENARIOS).

import { RakazoError, friendlyError, type RakazoApi, type RakazoTask } from './rakazo.ts'
import { isSettled, type Bot } from './types.ts'

export const SCENARIOS: Record<string, string> = {
  normal: 'Four bots that answer, stream, and ask for approval',
  busy: 'Every new task is refused because the bot is busy (409)',
  failing: 'Every task fails after a few seconds',
  unauthorized: 'Rakazo rejects the API key (401)',
  unreachable: 'Rakazo does not answer',
}
export const scenarioNames = () => Object.keys(SCENARIOS)

export const FAKE_BOTS: Bot[] = [
  { id: 'bot_glasses', name: 'Glasses', space: 'Personal' },
  { id: 'bot_research', name: 'Researcher', space: 'Personal' },
  { id: 'bot_ops', name: 'Homelab Ops', space: 'Homelab' },
  { id: 'bot_writer', name: 'Writer', space: 'Personal' },
]

const RESEARCH = `## Short answer

Yes. For a small team, **a single Postgres database** is the right call for at least the next year.

## Why

- It handles far more load than you have: tens of thousands of writes a second on modest hardware.
- One system to back up, monitor and upgrade, instead of three.
- Full-text search and JSON columns cover the two cases you were going to add Elasticsearch and Mongo for.

## When to revisit

1. Search needs typo tolerance or ranking that \`tsvector\` can't give you.
2. One table passes a few hundred million rows and queries on it slow down.
3. You need analytics over everything without hurting the app: add a read replica first.

## What I'd do this week

Turn on \`pg_stat_statements\`, set up nightly backups with a restore test, and write down the three numbers you'd watch: p95 query time, connections in use, and disk free.`

function glassesReply(input: string): string {
  const q = input.toLowerCase()
  if (/weather|rain|umbrella/.test(q)) return 'Light rain after 3pm, 9 degrees. Take a jacket.'
  if (/calendar|today|meeting|schedule/.test(q)) return 'Two things today: design review at 11, and a call with Sam at 2:30. The afternoon after that is free.'
  if (/remind/.test(q)) return 'Done. I\'ll remind you at 6pm.'
  if (/^(hi|hello|hey)\b/.test(q)) return 'Hi. What do you need?'
  return `Got it: "${input.slice(0, 80)}". I've added it to your list and I'll let you know when it's handled.`
}

interface Ctx {
  wait(ms: number): Promise<void>
  stream(text: string, ms: number): Promise<void>
  ask(question: string): Promise<string>
}
type Script = (input: string, ctx: Ctx) => Promise<void>

const SCRIPTS: Record<string, Script> = {
  bot_glasses: async (input, c) => {
    await c.wait(1200)
    await c.stream(glassesReply(input), 1500)
  },
  bot_research: async (_, c) => {
    await c.wait(2500)
    await c.stream(RESEARCH, 14000)
  },
  bot_ops: async (_, c) => {
    await c.wait(2000)
    await c.stream('Checked web-1: nginx is using 2.1 GB and climbing. ', 800)
    const answer = await c.ask('I want to restart nginx on web-1. It drops connections for about 5 seconds. Go ahead?')
    await c.wait(1000)
    if (/\b(no|don't|do not|stop|cancel|wait)\b/i.test(answer)) {
      await c.stream('OK, I left it alone. It will run out of memory in about 3 hours at this rate.', 800)
    } else {
      await c.stream('Restarting... ', 600)
      await c.wait(2500)
      await c.stream('Done. nginx on web-1 is back up, using 180 MB, and serving normally.', 1000)
    }
  },
  bot_writer: async (input, c) => {
    await c.wait(1500)
    await c.stream(
      `Here's a draft:\n\nHi all, quick update on ${input.replace(/^(write|draft)\s+(an?\s+)?/i, '').slice(0, 60) || 'the project'}. ` +
      'We shipped the first version on Friday and the feedback has been good. Two fixes are going out this week, ' +
      'and the next milestone is on track for the end of the month. Thanks for all the help getting here.',
      5000,
    )
  },
}

interface State {
  task: RakazoTask
  listeners: Set<(t: RakazoTask) => void>
  answer?: (input: string) => void
}

export interface FakeOptions {
  speed?: number // multiplies every delay; tests use a small number
  scenario?: string
  now?: () => number
}

export class FakeRakazo implements RakazoApi {
  scenario: string
  private speed: number
  private now: () => number
  private tasks = new Map<string, State>()
  private seq = 0

  constructor(o: FakeOptions = {}) {
    this.speed = o.speed ?? 1
    this.now = o.now ?? Date.now
    this.scenario = o.scenario ?? 'normal'
    if (!(this.scenario in SCENARIOS)) throw new Error(`Unknown mock scenario "${this.scenario}". Try: ${scenarioNames().join(', ')}`)
  }

  setScenario(name: string) {
    if (!(name in SCENARIOS)) throw new Error(`Unknown mock scenario "${name}". Try: ${scenarioNames().join(', ')}`)
    this.scenario = name
  }

  private gate() {
    if (this.scenario === 'unauthorized') throw new RakazoError(401, friendlyError(401, ''))
    if (this.scenario === 'unreachable') throw new RakazoError(0, 'Can\'t reach Rakazo (mock: unreachable).')
  }

  async listBots(): Promise<Bot[]> {
    this.gate()
    return FAKE_BOTS.map(b => ({ ...b }))
  }

  private find(id: string): State {
    const s = this.tasks.get(id)
    if (!s) throw new RakazoError(404, 'No such task.')
    return s
  }

  async createTask(bot: string, input: string): Promise<RakazoTask> {
    this.gate()
    const b = FAKE_BOTS.find(x => x.id === bot || x.name === bot)
    if (!b) throw new RakazoError(404, `No bot called "${bot}".`)
    const busy = [...this.tasks.values()].some(s => s.task.bot_id === b.id && s.task.status === 'working')
    if (this.scenario === 'busy' || busy) throw new RakazoError(409, friendlyError(409, ''))
    return this.start(b.id, input)
  }

  private start(botId: string, input: string): RakazoTask {
    const at = new Date(this.now()).toISOString()
    const task: RakazoTask = {
      id: `task_${++this.seq}_${Math.random().toString(36).slice(2, 8)}`,
      bot_id: botId, status: 'working', output: '', question: null, error: null, created_at: at, updated_at: at,
    }
    const state: State = { task, listeners: new Set() }
    this.tasks.set(task.id, state)
    void this.run(state, input)
    return { ...task }
  }

  private update(s: State, patch: Partial<RakazoTask>) {
    Object.assign(s.task, patch, { updated_at: new Date(this.now()).toISOString() })
    const copy = { ...s.task }
    for (const l of s.listeners) l(copy)
  }

  private async run(s: State, input: string) {
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms * this.speed))
    const ctx: Ctx = {
      wait,
      stream: async (text, ms) => {
        // In word-sized pieces, about 8 updates a second, like a real model.
        const words = text.split(/(?<=\s)/)
        const steps = Math.max(1, Math.round(ms / 125))
        const per = Math.max(1, Math.ceil(words.length / steps))
        for (let i = 0; i < words.length; i += per) {
          this.update(s, { output: s.task.output + words.slice(i, i + per).join('') })
          await wait(125)
        }
      },
      ask: question => new Promise(resolve => {
        s.answer = resolve
        this.update(s, { status: 'needs_input', question })
      }),
    }
    try {
      if (this.scenario === 'failing') {
        await wait(2500)
        throw new Error('The model provider returned an error (mock: failing).')
      }
      await (SCRIPTS[s.task.bot_id] ?? SCRIPTS.bot_glasses)(input, ctx)
      this.update(s, { status: 'completed' })
    } catch (e) {
      this.update(s, { status: 'failed', error: (e as Error).message })
    }
  }

  async getTask(id: string): Promise<RakazoTask> {
    this.gate()
    return { ...this.find(id).task }
  }

  async sendMessage(id: string, input: string): Promise<RakazoTask> {
    this.gate()
    const s = this.find(id)
    if (s.task.status === 'needs_input' && s.answer) {
      const answer = s.answer
      s.answer = undefined
      this.update(s, { status: 'working', question: null, output: s.task.output })
      answer(input)
      return { ...s.task }
    }
    if (s.task.status === 'working') throw new RakazoError(409, friendlyError(409, ''))
    return this.start(s.task.bot_id, input) // a follow-up to an ended task
  }

  async watch(id: string, onTask: (t: RakazoTask) => void, signal: AbortSignal): Promise<void> {
    this.gate()
    const s = this.find(id)
    onTask({ ...s.task })
    if (isSettled(s.task.status) || s.task.status === 'needs_input') return
    await new Promise<void>(resolve => {
      const done = () => {
        s.listeners.delete(listener)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const listener = (t: RakazoTask) => {
        onTask(t)
        if (isSettled(t.status) || t.status === 'needs_input') done()
      }
      s.listeners.add(listener)
      signal.addEventListener('abort', done)
    })
  }
}
