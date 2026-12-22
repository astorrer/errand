// The demo: the relay's fake bots, running on the phone. No network.
// What you "say" is a canned line that fits the bot, since there's no
// speech server to hear it.

import { FAKE_BOTS, FakeRakazo } from '../../relay/src/fake.ts'
import { TaskStore } from '../../relay/src/tasks.ts'
import { API_VERSION, type TaskView } from '../../relay/src/types.ts'
import { RelayError, type Backend, type VoiceHint } from './api.ts'

const LINES: Record<string, string[]> = {
  bot_glasses: ["What's the weather like this afternoon?", "What's on my calendar today?", 'Remind me to call Sam at six.'],
  bot_research: ['Should we stay on one Postgres database, or add a search engine?'],
  bot_ops: ['Web-1 feels slow. Can you take a look?'],
  bot_writer: ['Write an update for the team about the launch.'],
}
const ANSWERS = ['Yes, go ahead.']

export class DemoBackend implements Backend {
  private store: TaskStore
  private said = new Map<string, number>()

  constructor(speed = 1) {
    this.store = new TaskStore(new FakeRakazo({ speed }))
  }

  close() { this.store.close() }

  async status() { return { version: API_VERSION, rakazo: 'ok' as const, speech: true } }
  async bots() { return FAKE_BOTS.map(b => ({ ...b })) }
  async tasks() { return this.store.list() }

  async task(id: string, after?: string, waitSec = 0): Promise<TaskView> {
    const t = await this.store.wait(id, after, waitSec * 1000)
    if (!t) throw new RelayError(404, 'not_found', 'No such task.')
    return t
  }

  create(botId: string, input: string) { return this.store.create(botId, input).catch(rethrow) }
  reply(taskId: string, input: string) { return this.store.message(taskId, input).catch(rethrow) }

  async transcribe(_pcm: Uint8Array, hint: VoiceHint): Promise<string> {
    await new Promise(r => setTimeout(r, 600))
    const lines = hint.answering ? ANSWERS : LINES[hint.botId] ?? LINES.bot_glasses
    const key = hint.answering ? 'answer' : hint.botId
    const n = this.said.get(key) ?? 0
    this.said.set(key, n + 1)
    return lines[n % lines.length]
  }
}

function rethrow(e: unknown): never {
  const status = (e as { status?: number }).status ?? 0
  throw new RelayError(status, 'demo', (e as Error).message)
}
