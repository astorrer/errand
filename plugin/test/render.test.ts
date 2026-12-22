import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getTextWidth } from '@evenrealities/pretext'
import { FAKE_BOTS } from '../../relay/src/fake.ts'
import type { Bot, TaskStatus, TaskView } from '../../relay/src/types.ts'
import {
  BODY_W, HEADER_INNER_W, HOME, IDLE, LIST_ROWS, TEXT_ROWS,
  ascii, cellLine, pageLines, cellRegion, chatPageCount, conversationLines, listPages, renderScreen, screenToText, wrap,
  type Route, type Screen, type ScreenState, type Voice,
} from '../src/render.ts'

const now = new Date('2026-12-22T14:30:00')
const iso = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString()

function task(over: Partial<TaskView> & { botId: string; status: TaskStatus }): TaskView {
  const bot = FAKE_BOTS.find(b => b.id === over.botId)!
  return {
    id: `t_${Math.random().toString(36).slice(2)}`, botName: bot.name, input: 'Check on web-1', output: '', question: null, error: null,
    createdAt: iso(5), updatedAt: iso(1), ...over,
  }
}

const LONG = Array.from({ length: 40 }, (_, i) => `Sentence ${i + 1} of a long answer that wraps over several lines.`).join(' ')
const TASKS: TaskView[] = [
  task({ botId: 'bot_ops', status: 'needs_input', output: 'Checked web-1: nginx is using 2.1 GB.', question: 'Restart nginx on web-1? It drops connections for 5 seconds.', createdAt: iso(2) }),
  task({ botId: 'bot_research', status: 'working', output: LONG, input: 'Should we stay on one Postgres database?', createdAt: iso(3) }),
  task({ botId: 'bot_glasses', status: 'completed', output: 'Light rain after 3pm, 9\u00B0C. Take a jacket \u2014 it\u2019s cold.', input: "What's the weather?", createdAt: iso(10) }),
  task({ botId: 'bot_writer', status: 'failed', error: 'The model provider returned an error.', createdAt: iso(60) }),
]

const st = (route: Route, extra: Partial<ScreenState> = {}): ScreenState => ({
  route, now, loaded: true, bots: FAKE_BOTS, tasks: TASKS, voice: IDLE, speech: true, glasses: true, ...extra,
})
const screen = (route: Route, extra: Partial<ScreenState> = {}) => renderScreen(st(route, extra))

// Every screen reachable from Home by following list rows, in every page.
function walk(state: ScreenState): Screen[] {
  const seen = new Set<string>()
  const out: Screen[] = []
  const visit = (route: Route) => {
    const key = JSON.stringify(route)
    if (seen.has(key)) return
    seen.add(key)
    const sc = renderScreen({ ...state, route })
    out.push(sc)
    for (const r of sc.list?.rows ?? []) visit(r.go)
    if (route.kind === 'chat') {
      const pages = chatPageCount({ ...state, route })
      for (let p = 1; p < pages; p++) visit({ ...route, page: p })
    }
  }
  visit(HOME)
  return out
}

function assertFits(sc: Screen) {
  const where = `${JSON.stringify(sc.route)}\n${screenToText(sc)}`
  assert.ok(getTextWidth(sc.header) <= HEADER_INNER_W, `header too wide: ${where}`)
  assert.equal(sc.header, ascii(sc.header), `non-ASCII header: ${where}`)
  if (sc.list) {
    assert.ok(sc.list.rows.length <= LIST_ROWS, `too many rows: ${where}`)
    const w = cellRegion(sc).w
    for (const r of sc.list.rows) {
      assert.ok(getTextWidth(r.label) <= sc.list.width - 24, `label too wide: ${r.label}`)
      assert.ok(new TextEncoder().encode(r.label).length <= 63, `label over 63 bytes: ${r.label}`)
      assert.ok(getTextWidth(cellLine(r.cell, w)) <= w - 4, `cell too wide: ${r.cell.text}`)
      assert.equal(r.label + r.cell.text, ascii(r.label + r.cell.text), `non-ASCII row: ${where}`)
    }
  } else {
    const lines = sc.lines ?? []
    assert.ok(lines.length <= TEXT_ROWS, `too many lines (${lines.length}): ${where}`)
    for (const l of lines) {
      assert.ok(getTextWidth(l) <= BODY_W, `line too wide: ${l}`)
      assert.equal(l, ascii(l), `non-ASCII line: ${l}`)
    }
  }
}

test('home lists Tasks, then each bot with its latest task', () => {
  const home = screen(HOME)
  assert.equal(home.back, undefined)
  assert.equal(home.headerRight, '1 needs you  14:30')
  // Most recently used bots first.
  assert.deepEqual(home.list!.rows.map(r => r.label), ['Tasks', 'Homelab Ops', 'Researcher', 'Glasses', 'Writer'])
  assert.deepEqual(home.list!.rows[0].cell, { text: '1 needs you, 1 working', tone: 'bright' })
  assert.match(home.list!.rows[1].cell.text, /^needs you: Restart nginx/)
  assert.equal(home.list!.rows[1].cell.tone, 'bright')
  assert.match(home.list!.rows[2].cell.text, /^working 3:00  Sentence 1/)
  assert.match(home.list!.rows[3].cell.text, /^1m ago  Light rain after 3pm, 9C\. Take a jacket - it's cold\.$/)
  assert.match(home.list!.rows[4].cell.text, /^failed 1m ago$/)
  // Opening a bot opens its latest task.
  assert.deepEqual(home.list!.rows[1].go, { kind: 'chat', botId: 'bot_ops', taskId: TASKS[0].id, page: 0 })
})

test('a bot with no tasks shows its Space, and its chat says how to start', () => {
  const home = screen(HOME, { tasks: [] })
  assert.deepEqual(home.list!.rows.map(r => r.label), ['Glasses', 'Researcher', 'Homelab Ops', 'Writer'])
  assert.deepEqual(home.list!.rows[0].cell, { text: 'Personal', tone: 'dim' })
  const chat = screen({ kind: 'chat', botId: 'bot_glasses', page: 0 }, { tasks: [] })
  assert.equal(chat.headerLeft, 'Glasses')
  assert.match(chat.lines!.join(' '), /sends automatically/)
  assertFits(chat)
  const review = screen({ kind: 'chat', botId: 'bot_glasses', page: 0 }, { tasks: [], confirmVoice: true })
  assert.match(review.lines!.join(' '), /Review your words/)
  assertFits(review)
  const noVoice = screen({ kind: 'chat', botId: 'bot_glasses', page: 0 }, { tasks: [], speech: false })
  assert.match(noVoice.lines!.join(' '), /Voice is off on your relay/)
})

test('a long reply pages, with the page in the header', () => {
  const r: Route = { kind: 'chat', botId: 'bot_research', taskId: TASKS[1].id, page: 0 }
  const pages = chatPageCount(st(r))
  assert.ok(pages >= 4, `${pages} pages`)
  const first = screen(r)
  assert.equal(first.headerRight, `working 3:00  1/${pages}`)
  assert.equal(first.lines![0], '> Should we stay on one Postgres database?')
  const last = screen({ ...r, page: 99 }) // clamped
  assert.equal(last.headerRight, `working 3:00  ${pages}/${pages}`)
})

test('a question is shown at the end, bright, with how to answer', () => {
  const r: Route = { kind: 'chat', botId: 'bot_ops', taskId: TASKS[0].id, page: 0 }
  const sc = screen(r)
  assert.equal(sc.headerRight, 'needs you')
  assert.equal(sc.tone, 'bright')
  assert.deepEqual(sc.lines!.slice(-2), ['', 'Tap to answer.'])
  assert.ok(sc.lines!.some(l => l.startsWith('? Restart nginx')))
  const typed = conversationLines(st(r, { glasses: false }), TASKS[0], 'Homelab Ops')
  assert.equal(typed.at(-1), 'Answer on your phone.')
})

test('an answered question shows both turns', () => {
  const t = task({ botId: 'bot_ops', status: 'completed', input: 'Check web-1\n> Yes, go ahead', output: 'Done.' })
  const lines = conversationLines(st(HOME), t, 'Homelab Ops')
  assert.deepEqual(lines, ['> Check web-1', '>> Yes, go ahead', '', 'Done.', '', 'Tap to reply.'])
})

test('voice states replace the conversation', () => {
  const r: Route = { kind: 'chat', botId: 'bot_glasses', taskId: TASKS[2].id, page: 0 }
  const listening = screen(r, { voice: { kind: 'listening', ms: 3400, level: 0.5 } })
  assert.equal(listening.headerRight, 'listening 0:03')
  assert.equal(listening.lines![2], '[||||||||||..........]')
  const confirm = screen(r, { voice: { kind: 'confirm', text: 'Remind me to call Sam at six.' } })
  assert.deepEqual(confirm.lines, ['Send this to Glasses?', '', '"Remind me to call Sam at six."', '', 'Tap to send. Double-tap to discard.'])
  const answer = screen({ ...r, taskId: TASKS[0].id, botId: 'bot_ops' }, { voice: { kind: 'confirm', text: 'Yes' } })
  assert.equal(answer.lines![0], 'Answer Homelab Ops?')
})

test('every screen fits the display, in every state', () => {
  const many: Bot[] = Array.from({ length: 17 }, (_, i) => ({ id: `b${i}`, name: `A bot with a really long name number ${i}`, space: 'Some Space' }))
  const manyTasks = Array.from({ length: 30 }, (_, i) => task({ botId: FAKE_BOTS[i % 4].id, status: (['working', 'completed', 'failed', 'needs_input'] as const)[i % 4], output: LONG, question: LONG, error: LONG, input: LONG, createdAt: iso(i) }))
  const voices: Voice[] = [
    IDLE,
    { kind: 'listening', ms: 59_000, level: 1 },
    { kind: 'transcribing' },
    { kind: 'confirm', text: LONG },
    { kind: 'sending', text: LONG },
    { kind: 'notice', text: LONG },
  ]
  const states: ScreenState[] = [
    st(HOME),
    st(HOME, { tasks: [] }),
    st(HOME, { bots: [...FAKE_BOTS, ...many] }),
    st(HOME, { tasks: manyTasks }),
    st(HOME, { speech: false, glasses: false }),
    st(HOME, { bots: [] }),
    st(HOME, { setup: true }),
    st(HOME, { loaded: false }),
    st(HOME, { loaded: false, error: LONG }),
  ]
  let count = 0
  for (const s of states) {
    for (const voice of voices) {
      for (const sc of walk({ ...s, voice })) {
        assertFits(sc)
        count++
      }
    }
  }
  assert.ok(count > 200, `${count} screens checked`)
})

test('helpers: ascii, wrap, listPages, pageLines', () => {
  assert.deepEqual(pageLines(['a', 'b', '', 'c'], 2), [['a', 'b'], ['c']])
  assert.deepEqual(pageLines([], 2), [[]])
  assert.equal(ascii('caf\u00E9 \u201Cquoted\u201D \u2014 done\u2026 \u2022 item \u2192 next'), 'cafe "quoted" - done... - item -> next')
  assert.equal(ascii('emoji \u{1F600} gone'), 'emoji  gone')
  const w = wrap('a'.repeat(200))
  assert.ok(w.length > 1 && w.every(l => getTextWidth(l) <= BODY_W))
  assert.deepEqual(wrap('one\n\ntwo'), ['one', '', 'two'])
  assert.deepEqual(listPages([1, 2, 3, 4, 5, 6]).map(p => p.length), [6])
  assert.deepEqual(listPages([1, 2, 3, 4, 5, 6, 7]).map(p => p.length), [5, 2])
})

test('favorites stay above Tasks in pin order, ignoring missing and duplicate IDs', () => {
  const home = screen(HOME, { favorites: ['bot_writer', 'missing', 'bot_glasses', 'bot_writer'] })
  assertFits(home)
  const rows = home.list!.rows
  assert.deepEqual(rows.map(r => r.label), ['* Writer', '* Glasses', 'Tasks', 'Homelab Ops', 'Researcher'])
  assert.deepEqual(rows[0].go, { kind: 'chat', botId: 'bot_writer', taskId: TASKS[3].id, page: 0 })
  assert.equal(screen(HOME, { favorites: ['bot_ops'], tasks: [] }).list!.rows[0].label, '* Homelab Ops')
})
