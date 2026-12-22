// Keeps the tasks started through Errand, and follows each running one.
//
// Rakazo's API can't list tasks, so the relay remembers the ones the app
// started: their id, bot and what was asked. For a running task it holds one
// event stream open to Rakazo and keeps the latest state, so the app can
// long-poll the relay as often as it likes without spending Rakazo's limit
// of 60 requests a minute per key.
//
// Pure apart from timers; persistence is a callback (the relay writes a file,
// the app's demo keeps it in memory).

import { RakazoError, type RakazoApi, type RakazoTask } from './rakazo.ts'
import { plainText } from './text.ts'
import { isSettled, type Bot, type TaskView } from './types.ts'

export interface Tracked {
  task: RakazoTask
  input: string
  botName: string
}

export interface TaskStoreOptions {
  max?: number // tasks kept; the oldest settled ones go first
  load?: () => Tracked[]
  save?: (tasks: Tracked[]) => void
  // Rakazo's stream ends when a task asks a question, and an answer given in
  // Rakazo's own web app isn't announced, so questions are re-checked this often.
  recheckMs?: number
  retryMs?: number
  log?: (msg: string) => void
}

export function toView(t: Tracked): TaskView {
  const r = t.task
  return {
    id: r.id, botId: r.bot_id, botName: t.botName, input: t.input,
    status: r.status, output: plainText(r.output ?? ''), question: r.question ? plainText(r.question) : null,
    error: r.error, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}

export class TaskStore {
  private api: RakazoApi
  private tasks = new Map<string, Tracked>()
  private following = new Map<string, AbortController>()
  private checked = new Map<string, number>()
  private waiters = new Map<string, Set<() => void>>()
  private bots: { at: number; list: Bot[] } | undefined
  private o: Required<Omit<TaskStoreOptions, 'load' | 'save'>> & Pick<TaskStoreOptions, 'save'>
  private closed = false

  constructor(api: RakazoApi, o: TaskStoreOptions = {}) {
    this.api = api
    this.o = { max: o.max ?? 40, recheckMs: o.recheckMs ?? 30_000, retryMs: o.retryMs ?? 3000, log: o.log ?? (() => {}), save: o.save }
    for (const t of o.load?.() ?? []) this.tasks.set(t.task.id, t)
    for (const t of this.tasks.values()) if (t.task.status === 'working') this.follow(t.task.id)
  }

  close() {
    this.closed = true
    for (const c of this.following.values()) c.abort()
    this.following.clear()
  }

  // ---------- bots ----------

  async listBots(maxAgeMs = 60_000): Promise<Bot[]> {
    if (this.bots && Date.now() - this.bots.at < maxAgeMs) return this.bots.list
    const list = await this.api.listBots()
    this.bots = { at: Date.now(), list }
    return list
  }

  private async botName(id: string): Promise<string> {
    const known = this.bots?.list.find(b => b.id === id || b.name === id)
    if (known) return known.name
    try {
      return (await this.listBots(0)).find(b => b.id === id || b.name === id)?.name ?? id
    } catch {
      return id
    }
  }

  // ---------- tasks ----------

  list(): TaskView[] {
    // Questions can be answered elsewhere; check them now and then.
    for (const t of this.tasks.values()) {
      if (t.task.status === 'needs_input' && Date.now() - (this.checked.get(t.task.id) ?? 0) > this.o.recheckMs) {
        this.checked.set(t.task.id, Date.now())
        void this.refresh(t.task.id)
      }
    }
    return [...this.tasks.values()].sort((a, b) => b.task.created_at.localeCompare(a.task.created_at)).map(toView)
  }

  get(id: string): TaskView | undefined {
    const t = this.tasks.get(id)
    return t && toView(t)
  }

  // Returns once the task has changed since `after` (its updatedAt), or after
  // waitMs, whichever is first.
  async wait(id: string, after: string | undefined, waitMs: number): Promise<TaskView | undefined> {
    const t = this.tasks.get(id)
    if (!t) return undefined
    if (!after || t.task.updated_at !== after || waitMs <= 0) return toView(t)
    if (t.task.status === 'needs_input' && !this.following.has(id)) void this.refresh(id)
    await new Promise<void>(resolve => {
      const set = this.waiters.get(id) ?? new Set()
      this.waiters.set(id, set)
      const done = () => {
        clearTimeout(timer)
        set.delete(done)
        resolve()
      }
      const timer = setTimeout(done, waitMs)
      set.add(done)
    })
    return this.get(id)
  }

  async create(bot: string, input: string): Promise<TaskView> {
    const task = await this.api.createTask(bot, input)
    return this.track(task, input, await this.botName(task.bot_id))
  }

  // Answers a question, or follows up on an ended task (which starts a new one).
  async message(id: string, input: string): Promise<TaskView> {
    const before = this.tasks.get(id)
    const task = await this.api.sendMessage(id, input)
    if (task.id === id && before) {
      // The same task carries on: it now also holds the answer.
      before.input = `${before.input}\n> ${input}`
      this.apply(task)
      this.follow(id)
      return toView(before)
    }
    return this.track(task, input, before?.botName ?? await this.botName(task.bot_id))
  }

  private track(task: RakazoTask, input: string, botName: string): TaskView {
    const t: Tracked = { task, input, botName }
    this.tasks.set(task.id, t)
    this.trim()
    this.persist()
    if (!isSettled(task.status)) this.follow(task.id)
    return toView(t)
  }

  private trim() {
    const all = [...this.tasks.values()].sort((a, b) => a.task.created_at.localeCompare(b.task.created_at))
    for (const t of all) {
      if (this.tasks.size <= this.o.max) break
      if (t.task.status === 'working') continue
      this.tasks.delete(t.task.id)
      this.checked.delete(t.task.id)
    }
  }

  private apply(task: RakazoTask) {
    const t = this.tasks.get(task.id)
    if (!t) return
    const changed = t.task.updated_at !== task.updated_at || t.task.status !== task.status || t.task.output !== task.output
    t.task = task
    if (!changed) return
    if (task.status !== 'working') this.persist() // not on every streamed word
    for (const w of [...(this.waiters.get(task.id) ?? [])]) w()
  }

  private async refresh(id: string) {
    try {
      const task = await this.api.getTask(id)
      this.apply(task)
      if (task.status === 'working') this.follow(id)
    } catch (e) {
      this.o.log(`refresh ${id} failed: ${(e as Error).message}`)
    }
  }

  // One event stream per running task, reopened if it drops.
  private follow(id: string) {
    if (this.closed || this.following.has(id)) return
    const ctrl = new AbortController()
    this.following.set(id, ctrl)
    void (async () => {
      let failures = 0
      while (!ctrl.signal.aborted && !this.closed) {
        try {
          await this.api.watch(id, task => this.apply(task), ctrl.signal)
          failures = 0
        } catch (e) {
          failures++
          this.o.log(`stream for ${id} failed: ${(e as Error).message}`)
          if (e instanceof RakazoError && e.status === 404) break
        }
        const t = this.tasks.get(id)
        if (!t || t.task.status !== 'working') break
        // The stream ended but the task still runs: read it, then listen again.
        await new Promise(r => setTimeout(r, Math.min(30_000, this.o.retryMs * 2 ** Math.min(failures, 4))))
        if (ctrl.signal.aborted) break
        await this.refresh(id)
        if (this.tasks.get(id)?.task.status !== 'working') break
      }
      if (this.following.get(id) === ctrl) this.following.delete(id)
    })()
  }

  private persist() {
    try {
      this.o.save?.([...this.tasks.values()])
    } catch (e) {
      this.o.log(`saving tasks failed: ${(e as Error).message}`)
    }
  }
}
