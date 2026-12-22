// Pure screen layout for the 576x288 glasses display.
// No SDK imports here, so this runs in tests and in the phone-side preview.
//
//   Home     your bots (and Tasks), as a native list: swipe moves, tap opens
//   Tasks    the tasks you've sent, newest first
//   Chat     one bot: what you asked and what it said, paged; tap to talk
//
// Display facts (measured on Rackglance, same firmware): the font is
// proportional, so text is placed with @evenrealities/pretext's glyph widths;
// a text page fits 8 lines; list rows are 40px apart and the firmware sends no
// event when the highlight moves, so a list's labels must stay put while
// the cells beside them update in place.

import { getTextWidth, pxTruncate } from '@evenrealities/pretext'
import type { Bot, TaskView } from '../../relay/src/types.ts'

export const SCREEN = { width: 576, height: 288 }
export const HEADER_H = 40
export const BODY_Y = 44
export const TEXT_ROWS = 8
export const LIST_ROWS = 6
export const LIST_ROW_H = 40
export const SPACE_PX = getTextWidth(' ')
export const MARGIN = 16
export const LIST_X = 8
export const BODY_W = SCREEN.width - 2 * MARGIN
// Header container minus its padding, less a little slack: a line that
// reaches the exact edge wraps and shows a scrollbar.
export const HEADER_INNER_W = SCREEN.width - 2 * MARGIN - 12 - 10
export const HOME_LIST_W = 220
export const TASKS_LIST_W = 190

export type Route =
  | { kind: 'home'; page: number }
  | { kind: 'tasks'; page: number }
  | { kind: 'chat'; botId: string; taskId?: string; page: number }

export const HOME: Route = { kind: 'home', page: 0 }

export type Tone = 'dim' | 'normal' | 'bright'

export type Voice =
  | { kind: 'idle' }
  | { kind: 'listening'; ms: number; level: number }
  | { kind: 'transcribing' }
  | { kind: 'confirm'; text: string }
  | { kind: 'sending'; text: string }
  | { kind: 'notice'; text: string } // an error or a hint, until the next action

export const IDLE: Voice = { kind: 'idle' }

export interface Cell { text: string; tone?: Tone }

export interface Row {
  label: string // drawn by the native list; keep it stable
  cell: Cell
  go: Route
}

export interface Screen {
  route: Route
  back?: Route // double-tap target; undefined means "exit the app"
  header: string
  headerLeft: string
  headerRight: string
  list?: { width: number; rows: Row[] }
  lines?: string[] // text pages: one full-width column
  tone?: Tone
  pages?: { page: number; pages: number }
  // Same structure => same containers => text can be updated in place.
  structure: string
}

export interface ScreenState {
  route: Route
  now: Date
  setup?: boolean // no relay entered yet
  demo?: boolean
  error?: string // the relay can't be reached
  loaded: boolean // bots have been fetched at least once
  favorites?: string[]
  confirmVoice?: boolean
  bots: Bot[]
  tasks: TaskView[] // newest first
  voice: Voice
  speech: boolean // the relay can transcribe
  glasses: boolean // a microphone is available (false in a browser preview)
}

// ---------- text helpers ----------

export const textWidth = (s: string) => getTextWidth(s)

// The firmware drops glyphs it lacks; keep to ASCII.
export function ascii(s: string): string {
  return s
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2022\u00B7\u25CF\u25AA]/g, '-')
    .replace(/[\u2192\u21D2]/g, '->')
    .replace(/[\u00A0\u2007\u202F\u2009]/g, ' ')
    .replace(/\u00B0([CF])\b/g, '$1').replace(/\u00B0/g, ' degrees')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\n]/g, '')
}

export function clip(s: string, px: number): string {
  return pxTruncate(s, px)
}

// Lays segments out on one line by padding with spaces. Right-aligned
// segments end at x.
export interface Seg { text: string; x: number; align?: 'right' }
export function composeLine(segs: Seg[]): string {
  let out = ''
  let cursor = 0
  for (const seg of segs) {
    if (!seg.text) continue
    const w = getTextWidth(seg.text)
    const start = seg.align === 'right' ? seg.x - w : seg.x
    const min = out ? 1 : 0
    const gap = (start - cursor) / SPACE_PX
    let spaces = Math.max(min, seg.align === 'right' ? Math.floor(gap) : Math.round(gap))
    while (seg.align === 'right' && spaces > min && getTextWidth(out + ' '.repeat(spaces) + seg.text) > seg.x) spaces--
    out += ' '.repeat(spaces) + seg.text
    cursor = getTextWidth(out)
  }
  return out
}

// Word-wraps to a pixel width, keeping blank lines. Words too long for a
// line are broken.
export function wrap(text: string, px = BODY_W): string[] {
  const out: string[] = []
  for (const para of ascii(text).split('\n')) {
    let line = ''
    for (let word of para.split(/\s+/).filter(Boolean)) {
      while (getTextWidth(word) > px) {
        const head = clip(word, px).replace(/\.\.\.$|…$/, '')
        const cut = Math.max(1, head.length - 1)
        if (line) { out.push(line); line = '' }
        out.push(word.slice(0, cut) + '-')
        word = word.slice(cut)
      }
      if (line && getTextWidth(`${line} ${word}`) > px) {
        out.push(line)
        line = word
      } else {
        line = line ? `${line} ${word}` : word
      }
    }
    out.push(line)
  }
  while (out.length && !out[out.length - 1]) out.pop()
  return out
}

// Text pages of n lines; a page never starts with a blank line.
export function pageLines(lines: string[], n = TEXT_ROWS): string[][] {
  const pages: string[][] = []
  let page: string[] = []
  for (const l of lines) {
    if (!page.length && !l && pages.length) continue
    page.push(l)
    if (page.length === n) {
      pages.push(page)
      page = []
    }
  }
  if (page.length || !pages.length) pages.push(page)
  return pages
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out.length ? out : [[]]
}

export function ago(ms: number): string {
  const s = Math.max(0, ms / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 3600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
}

export function clock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function meter(level: number, width = 20): string {
  const n = Math.round(Math.min(1, Math.max(0, level)) * width)
  return '[' + '|'.repeat(n) + '.'.repeat(width - n) + ']'
}

const oneLine = (s: string) => ascii(s).replace(/\s+/g, ' ').trim()
const since = (st: ScreenState, iso: string) => st.now.getTime() - Date.parse(iso)

// Splits list items into pages of at most LIST_ROWS rows, counting the
// "< Prev" / "Next >" rows that paging needs.
export function listPages<T>(items: T[], rows = LIST_ROWS): T[][] {
  const pages: T[][] = []
  let i = 0
  while (i < items.length || pages.length === 0) {
    const cap = rows - (pages.length ? 1 : 0)
    const rest = items.length - i
    const take = rest <= cap ? rest : cap - 1
    pages.push(items.slice(i, i + take))
    i += take
    if (rest <= cap) break
  }
  return pages
}

function paged<T>(items: T[], page: number, route: (page: number) => Route, toRow: (item: T) => Row) {
  const pages = listPages(items)
  const p = Math.min(Math.max(0, page), pages.length - 1)
  const rows: Row[] = []
  if (p > 0) rows.push({ label: '< Prev', cell: { text: `page ${p} of ${pages.length}`, tone: 'dim' }, go: route(p - 1) })
  rows.push(...pages[p].map(toRow))
  if (p < pages.length - 1) rows.push({ label: 'Next >', cell: { text: `page ${p + 2} of ${pages.length}`, tone: 'dim' }, go: route(p + 1) })
  return { rows, page: p, pages: pages.length }
}

// ---------- task status in words ----------

export function latestFor(st: ScreenState, botId: string): TaskView | undefined {
  return st.tasks.find(t => t.botId === botId)
}

const needsYou = (st: ScreenState) => st.tasks.filter(t => t.status === 'needs_input').length
const working = (st: ScreenState) => st.tasks.filter(t => t.status === 'working').length

// One line about a task, for a list cell.
export function taskCell(st: ScreenState, t: TaskView, withInput = false): Cell {
  const asked = withInput ? `  ${oneLine(t.input.split('\n')[0])}` : ''
  switch (t.status) {
    case 'working': return { text: `working ${elapsed(since(st, t.createdAt))}${withInput ? asked : t.output ? `  ${oneLine(t.output)}` : ''}`, tone: 'normal' }
    case 'needs_input': return { text: `needs you: ${oneLine(t.question ?? '')}`, tone: 'bright' }
    case 'failed': return { text: `failed ${ago(since(st, t.updatedAt))}${asked}`, tone: 'normal' }
    case 'cancelled': return { text: `cancelled ${ago(since(st, t.updatedAt))}${asked}`, tone: 'dim' }
    default: return { text: withInput ? `done ${ago(since(st, t.updatedAt))}${asked}` : `${ago(since(st, t.updatedAt))}  ${oneLine(t.output)}`, tone: 'dim' }
  }
}

function statusWord(st: ScreenState, t: TaskView | undefined): string {
  if (!t) return ''
  switch (t.status) {
    case 'working': return `working ${elapsed(since(st, t.createdAt))}`
    case 'needs_input': return 'needs you'
    case 'failed': return 'failed'
    case 'cancelled': return 'cancelled'
    default: return `done ${clock(new Date(t.updatedAt))}`
  }
}

// ---------- screens ----------

function header(left: string, right: string) {
  const r = ascii(right)
  const room = HEADER_INNER_W - (r ? getTextWidth(r) + 24 : 0)
  const l = clip(ascii(left), room)
  return { header: composeLine([{ text: l, x: 0 }, { text: r, x: HEADER_INNER_W, align: 'right' }]), headerLeft: l, headerRight: r }
}

function textScreen(st: ScreenState, back: Route | undefined, left: string, right: string, lines: string[], tone?: Tone, pages?: { page: number; pages: number }): Screen {
  const pageMark = pages && pages.pages > 1 ? `${pages.page + 1}/${pages.pages}` : ''
  return {
    route: st.route,
    back,
    ...header(left, [right, pageMark].filter(Boolean).join('  ')),
    lines: lines.slice(0, TEXT_ROWS).map(l => clip(l, BODY_W)),
    tone,
    pages,
    structure: 'text', // tone changes are pushed in place
  }
}

function listScreen(st: ScreenState, back: Route | undefined, left: string, right: string, width: number, list: ReturnType<typeof paged>): Screen {
  const pageMark = list.pages > 1 ? `${list.page + 1}/${list.pages}` : ''
  const rows = list.rows.map(r => ({ ...r, label: clip(ascii(r.label), width - 24), cell: { ...r.cell, text: ascii(r.cell.text) } }))
  return {
    route: st.route,
    back,
    ...header(left, [right, pageMark].filter(Boolean).join('  ')),
    list: { width, rows },
    structure: `list:${width}:${rows.map(r => r.label).join('|')}`,
  }
}

const full = (text: string) => wrap(text)

export function renderScreen(st: ScreenState): Screen {
  if (st.setup) {
    return textScreen({ ...st, route: HOME }, undefined, 'Errand', '', [
      'Welcome to Errand.', '',
      ...full('Open Errand in the Even app on your phone to connect your Rakazo bots.'),
      '', 'Tap to try a demo with sample bots.', 'Double-tap to exit.',
    ])
  }
  if (!st.loaded) {
    const lines = st.error
      ? ["Can't reach your relay.", '', ...full(st.error).slice(0, 4), '', 'Retrying. Double-tap to exit.']
      : ['Connecting...']
    return textScreen({ ...st, route: HOME }, undefined, 'Errand', '', lines)
  }
  switch (st.route.kind) {
    case 'home': return home(st, st.route.page)
    case 'tasks': return tasksPage(st, st.route.page)
    case 'chat': return chatPage(st, st.route)
  }
}

// Bots you've sent something to come first, most recent first; the rest
// keep Rakazo's order. The order only changes when you use another bot, so
// the list (and its highlight) stays put while tasks update.
export function botsByUse(st: ScreenState): Bot[] {
  const rank = (b: Bot) => {
    const i = st.tasks.findIndex(t => t.botId === b.id)
    return i < 0 ? Infinity : i
  }
  const used = st.bots.filter(b => rank(b) < Infinity).sort((a, b) => rank(a) - rank(b))
  return [...used, ...st.bots.filter(b => rank(b) === Infinity)]
}

function home(st: ScreenState, page: number): Screen {
  type Item = { kind: 'tasks' } | { kind: 'bot'; bot: Bot }
  const favorites = new Set(st.favorites)
  const ordered = botsByUse(st)
  const items: Item[] = []
  for (const id of favorites) {
    const bot = ordered.find(b => b.id === id)
    if (bot) items.push({ kind: 'bot', bot })
  }
  if (st.tasks.length) items.push({ kind: 'tasks' })
  for (const bot of ordered) {
    if (!favorites.has(bot.id)) items.push({ kind: 'bot', bot })
  }
  if (!items.length) {
    return textScreen(st, undefined, 'Errand', '', ['No bots yet.', '', ...full('Make a bot in Rakazo, and it shows up here. Your Rakazo API key only sees the bots you can use.')], 'dim')
  }
  const list = paged(items, page, p => ({ kind: 'home', page: p }), (item): Row => {
    if (item.kind === 'tasks') {
      const n = needsYou(st)
      const w = working(st)
      const parts = [n ? `${n} need${n === 1 ? 's' : ''} you` : '', w ? `${w} working` : ''].filter(Boolean)
      const latest = st.tasks[0]
      const cell: Cell = parts.length
        ? { text: parts.join(', '), tone: n ? 'bright' : 'normal' }
        : { text: `${latest.botName}, ${statusWord(st, latest).replace(/ \d\d:\d\d$/, '')} ${ago(since(st, latest.updatedAt))}`, tone: 'dim' }
      return { label: 'Tasks', cell, go: { kind: 'tasks', page: 0 } }
    }
    const t = latestFor(st, item.bot.id)
    const cell: Cell = t ? taskCell(st, t) : { text: item.bot.space ?? '', tone: 'dim' }
    return { label: (favorites.has(item.bot.id) ? '* ' : '') + item.bot.name, cell, go: { kind: 'chat', botId: item.bot.id, taskId: t?.id, page: 0 } }
  })
  const n = needsYou(st)
  const right = [n ? `${n} need${n === 1 ? 's' : ''} you` : '', clock(st.now)].filter(Boolean).join('  ')
  return listScreen(st, undefined, st.demo ? 'Errand   Demo' : 'Errand', right, HOME_LIST_W, list)
}

function tasksPage(st: ScreenState, page: number): Screen {
  const list = paged(st.tasks, page, p => ({ kind: 'tasks', page: p }), (t): Row => ({
    label: t.botName,
    cell: taskCell(st, t, true),
    go: { kind: 'chat', botId: t.botId, taskId: t.id, page: 0 },
  }))
  return listScreen(st, HOME, 'Tasks', `${st.tasks.length} recent`, TASKS_LIST_W, list)
}

// Everything the chat page could show for a task, before paging.
export function conversationLines(st: ScreenState, t: TaskView | undefined, botName: string): string[] {
  if (!t) {
    const how = !st.speech
      ? ['Voice is off on your relay, so type it on your phone instead.']
      : !st.glasses
        ? ['Type it on your phone. (Voice needs the glasses.)']
        : ['Tap to talk. Pause or tap to finish.', st.confirmVoice ? 'Review your words before sending.' : 'Your message sends automatically.', '', st.route.kind === 'chat' && st.favorites?.includes(st.route.botId) ? 'Pinned to Home. Menu > Unpin.' : 'Menu > Pin to keep this bot on Home.']
    return [...how.flatMap(full), '', 'Double-tap to go back.']
  }
  const lines: string[] = []
  for (const [i, part] of t.input.split('\n> ').entries()) lines.push(...wrap(`${i ? '>> ' : '> '}${part}`))
  lines.push('')
  if (t.output) lines.push(...full(t.output))
  else if (t.status === 'working') lines.push('Working on it...')
  if (t.status === 'needs_input') {
    if (t.output) lines.push('')
    lines.push(...full(`? ${t.question ?? `${botName} needs your input.`}`), '', st.speech && st.glasses ? 'Tap to answer.' : 'Answer on your phone.')
  } else if (t.status === 'failed') {
    lines.push(...(t.output ? [''] : []), ...full(`It failed: ${t.error ?? 'no reason given'}`))
  } else if (t.status === 'completed' && !t.output) {
    lines.push('(Done, with nothing to say.)')
  }
  if (t.status !== 'working' && t.status !== 'needs_input' && st.speech && st.glasses) lines.push('', 'Tap to reply.')
  return lines
}

function voiceLines(st: ScreenState, v: Voice, botName: string, answering: boolean): { lines: string[]; right: string; tone?: Tone } | undefined {
  switch (v.kind) {
    case 'listening':
      return {
        right: `listening ${elapsed(v.ms)}`,
        tone: 'bright',
        lines: ['Listening...', '', meter(v.level), '', st.confirmVoice ? 'Pause or tap to review.' : 'Pause or tap to send.', 'Double-tap to cancel.'],
      }
    case 'transcribing': return { right: '', lines: ['Got it. Turning it into text...'] }
    case 'confirm': {
      const said = wrap(`"${v.text}"`).slice(0, 4)
      return {
        right: '',
        tone: 'bright',
        lines: [answering ? `Answer ${botName}?` : `Send this to ${botName}?`, '', ...said, '', 'Tap to send. Double-tap to discard.'],
      }
    }
    case 'sending': return { right: '', lines: [...wrap(`> ${v.text}`).slice(0, 5), '', 'Sending...'] }
    case 'notice': return { right: '', lines: [...full(v.text).slice(0, 5), '', st.speech && st.glasses ? 'Tap to try again. Double-tap to go back.' : 'Double-tap to go back.'] }
    default: return undefined
  }
}

export function chatTask(st: ScreenState, r: Extract<Route, { kind: 'chat' }>): TaskView | undefined {
  return r.taskId ? st.tasks.find(t => t.id === r.taskId) : undefined
}

export function chatPageCount(st: ScreenState): number {
  if (st.route.kind !== 'chat') return 1
  const bot = st.bots.find(b => b.id === (st.route as { botId: string }).botId)
  return pageLines(conversationLines(st, chatTask(st, st.route), bot?.name ?? 'The bot')).length
}

function chatPage(st: ScreenState, r: Extract<Route, { kind: 'chat' }>): Screen {
  const t = chatTask(st, r)
  const name = st.bots.find(b => b.id === r.botId)?.name ?? t?.botName ?? 'Bot'
  const v = voiceLines(st, st.voice, name, t?.status === 'needs_input')
  if (v) return textScreen(st, HOME, name, v.right, v.lines, v.tone)
  const pages = pageLines(conversationLines(st, t, name))
  const p = Math.min(Math.max(0, r.page), pages.length - 1)
  return textScreen(st, HOME, name, statusWord(st, t), pages[p], t?.status === 'needs_input' && p === pages.length - 1 ? 'bright' : undefined, { page: p, pages: pages.length })
}

// Where a list page's cells go: right of the list, one per row.
export function cellRegion(sc: Screen) {
  const x = LIST_X + sc.list!.width + 10
  return { x, y: BODY_Y, w: SCREEN.width - x - 8, h: sc.list!.rows.length * LIST_ROW_H }
}

export function cellLine(c: Cell, width: number): string {
  return clip(c.text, width - 4)
}

// ---------- plain-text preview (tests and debugging) ----------

export function screenToText(sc: Screen): string {
  const out: string[] = [sc.header, '']
  if (sc.list) {
    const w = cellRegion(sc).w
    for (const r of sc.list.rows) out.push(`  ${r.label.padEnd(22)} ${cellLine(r.cell, w)}`)
  } else {
    out.push(...(sc.lines ?? []))
  }
  return out.join('\n')
}
