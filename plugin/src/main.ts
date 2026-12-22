import {
  waitForEvenAppBridge,
  AudioInputSource,
  CreateStartUpPageContainer,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { isSettled, type Bot, type TaskView } from '../../relay/src/types.ts'
import { RelayBackend, RelayError, type Backend, type RelaySettings } from './api.ts'
import { DemoBackend } from './demo.ts'
import { renderPreview } from './draw.ts'
import {
  BODY_Y, HEADER_H, HOME, IDLE, LIST_ROW_H, LIST_X, MARGIN, SCREEN,
  cellLine, cellRegion, chatPageCount, chatTask, latestFor, renderScreen,
  type Route, type Screen, type ScreenState, type Tone, type Voice,
} from './render.ts'
import { INSTALL_COMMAND, normalizeUrl } from './setup.ts'
import { Recorder } from './voice.ts'

// Glasses controls:
//   lists        swipe moves the highlight, tap opens, double-tap goes back
//   a bot        tap to talk (tap again or stop talking to finish), or hold
//                while you talk; swipe pages; double-tap goes back
//   Home         double-tap exits
//   menu         Home / Tasks / Refresh (system context menu)
const TASKS_MS = 10_000
const BOTS_MS = 5 * 60_000
const TICK_MS = 5000 // keeps "working 1:23" counting
const LISTEN_PAINT_MS = 500
const FOLLOW_WAIT_SEC = 20
const MENU = { home: 1, tasks: 2, refresh: 3, pin: 4 }

const state = {
  route: HOME as Route,
  bots: [] as Bot[],
  tasks: [] as TaskView[],
  loaded: false,
  error: undefined as string | undefined,
  speech: false,
  voice: IDLE as Voice,
  confirmVoice: false,
  favorites: [] as string[],
  demoFavorites: [] as string[],
  // VITE_RELAY_URL and VITE_RELAY_TOKEN (plugin/.env.local) prefill the
  // settings in dev only. Packed builds contain neither.
  settings: {
    url: (import.meta.env.DEV && import.meta.env.VITE_RELAY_URL) || '',
    token: (import.meta.env.DEV && import.meta.env.VITE_RELAY_TOKEN) || '',
  } as RelaySettings,
  demo: undefined as DemoBackend | undefined,
}

let bridge: EvenAppBridge | undefined
let backend: Backend = new RelayBackend(state.settings)
let generation = 0 // bumps when the backend changes, so stale answers are dropped

// ---------- storage (bridge storage on device, localStorage in a browser) ----------

async function load(key: string): Promise<string> {
  if (bridge) return (await bridge.getLocalStorage(key)) ?? ''
  try { return localStorage.getItem(key) ?? '' } catch { return '' }
}
async function save(key: string, value: string) {
  if (bridge) await bridge.setLocalStorage(key, value)
  else try { localStorage.setItem(key, value) } catch { /* private mode */ }
}

// ---------- screen ----------

const needsSetup = () => !state.settings.url || !state.settings.token

function screenState(): ScreenState {
  return {
    route: state.route,
    now: new Date(),
    setup: needsSetup() && !state.demo,
    demo: !!state.demo,
    error: state.error,
    loaded: state.loaded,
    bots: state.bots,
    favorites: pins(),
    confirmVoice: state.confirmVoice,
    tasks: state.tasks,
    voice: state.voice,
    speech: state.speech,
    glasses: !!bridge,
  }
}

const currentScreen = () => renderScreen(screenState())

const pins = () => state.demo ? state.demoFavorites : state.favorites

async function togglePin(id: string) {
  const ids = pins()
  const index = ids.indexOf(id)
  if (index < 0) ids.push(id)
  else ids.splice(index, 1)
  if (state.route.kind === 'home') state.route = HOME
  fillBotPicker()
  void paint()
  if (!state.demo) await save('favorites', JSON.stringify(ids))
}

const menu = () => new MenuContainerProperty({
  menuItems: [
    new MenuItemProperty({ itemID: MENU.home, itemName: 'Home' }),
    new MenuItemProperty({ itemID: MENU.tasks, itemName: 'Tasks' }),
    state.route.kind === 'chat'
      ? new MenuItemProperty({ itemID: MENU.pin, itemName: pins().includes(state.route.botId) ? 'Unpin' : 'Pin' })
      : new MenuItemProperty({ itemID: MENU.refresh, itemName: 'Refresh' }),
  ],
})

interface TextBox { id: number; name: string; x: number; y: number; w: number; h: number; text: string; capture?: boolean; tone?: Tone; border?: boolean; pad?: number }

// textColor 0..4 measures at about 70%, 77%, 77%, 90% and 100% brightness.
const BRIGHTNESS: Record<Tone, number> = { bright: 4, normal: 3, dim: 0 }

// Container ids: 1 header, 2 rule, 3 list, 4..9 list cells or the text body.
function textBoxes(sc: Screen): TextBox[] {
  const boxes: TextBox[] = [
    { id: 1, name: 'header', x: MARGIN, y: 0, w: SCREEN.width - 2 * MARGIN, h: HEADER_H, text: sc.header, pad: 6, tone: 'bright' },
    { id: 2, name: 'rule', x: MARGIN, y: HEADER_H - 1, w: SCREEN.width - 2 * MARGIN, h: 2, text: ' ', border: true },
  ]
  if (sc.list) {
    const region = cellRegion(sc)
    sc.list.rows.forEach((r, i) => boxes.push({
      // A text line's centre sits ~14px below its container top; a list
      // row's centre is 20px below the row top. Offset by the difference.
      id: 4 + i, name: `row${i}`, x: region.x, y: BODY_Y + 6 + i * LIST_ROW_H, w: region.w, h: LIST_ROW_H - 4,
      text: cellLine(r.cell, region.w), tone: r.cell.tone,
    }))
  } else {
    boxes.push({
      id: 4, name: 'body', x: MARGIN, y: BODY_Y + 2, w: SCREEN.width - MARGIN, h: SCREEN.height - BODY_Y - 2,
      text: (sc.lines ?? []).join('\n'), capture: true, tone: sc.tone,
    })
  }
  return boxes
}

const Z = { list: 10, text: 20 }

const toText = (b: TextBox) => new TextContainerProperty({
  xPosition: b.x, yPosition: b.y, width: b.w, height: b.h,
  borderWidth: b.border ? 1 : 0, borderColor: b.border ? 4 : 0, paddingLength: b.pad ?? 0,
  containerID: b.id, containerName: b.name,
  content: b.text || ' ', // empty content is rejected
  textColor: BRIGHTNESS[b.tone ?? 'normal'],
  isEventCapture: b.capture ? 1 : 0,
  zOrderIndex: Z.text + b.id,
})

function pageFor(sc: Screen) {
  const textObject = textBoxes(sc).map(toText)
  const listObject = sc.list
    ? [new ListContainerProperty({
        // Exactly as tall as its rows: the firmware centres a list vertically
        // in spare space, which would push rows out of line with the cells.
        xPosition: LIST_X, yPosition: BODY_Y, width: sc.list.width, height: sc.list.rows.length * LIST_ROW_H,
        borderWidth: 0, borderColor: 0, paddingLength: 0,
        containerID: 3, containerName: 'list', isEventCapture: 1, zOrderIndex: Z.list,
        itemContainer: new ListItemContainerProperty({
          itemCount: sc.list.rows.length,
          itemWidth: sc.list.width - 4,
          isItemSelectBorderEn: 1,
          itemName: sc.list.rows.map(r => r.label),
        }),
      })]
    : []
  return { containerTotalNum: textObject.length + listObject.length, textObject, listObject, menuObject: menu() }
}

let shown: { structure: string; texts: Map<number, string> } | undefined
let rebuildRetries = 0

// Serialize paints: a refresh and a tap must not interleave their sends.
let painting: Promise<void> = Promise.resolve()
function paint(): Promise<void> {
  painting = painting.then(paintNow).catch(e => console.error('paint failed', e))
  return painting
}

async function paintNow() {
  const sc = currentScreen()
  showPreview(sc)
  if (!bridge) return
  const boxes = textBoxes(sc)
  const textKey = (b: TextBox) => `${b.tone ?? ''}|${b.text}`
  const structure = sc.structure + (state.route.kind === 'chat' && pins().includes(state.route.botId) ? ':pinned' : '')
  if (!shown || shown.structure !== structure) {
    const page = pageFor(sc)
    let ok = shown
      ? await bridge.rebuildPageContainer(new RebuildPageContainer(page))
      : (await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(page))) === 0
    // A page can already exist if the web view reloaded (e.g. dev hot reload).
    if (!ok && !shown) ok = await bridge.rebuildPageContainer(new RebuildPageContainer(page))
    if (!ok) {
      // The firmware rejects rebuilds while the system menu is closing.
      console.warn('page build rejected, retrying:', sc.structure)
      shown = { structure: '(dirty)', texts: new Map() }
      if (++rebuildRetries <= 5) setTimeout(() => void paint(), 400)
      return
    }
    rebuildRetries = 0
  } else {
    for (const b of boxes) {
      if (shown.texts.get(b.id) === textKey(b)) continue
      await bridge.textContainerUpgrade(new TextContainerUpgrade({
        containerID: b.id, containerName: b.name, content: b.text || ' ', textColor: BRIGHTNESS[b.tone ?? 'normal'],
      }))
    }
  }
  shown = { structure, texts: new Map(boxes.map(b => [b.id, textKey(b)])) }
}

// ---------- data ----------

function upsert(task: TaskView) {
  const rest = state.tasks.filter(t => t.id !== task.id)
  state.tasks = [task, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

const message = (e: unknown) => (e as Error).message || String(e)

async function refresh(full = false) {
  if (needsSetup() && !state.demo) {
    setStatus(state.settings.url || state.settings.token ? 'Enter both the URL and token' : 'Not set up yet')
    await paint()
    return
  }
  const gen = generation
  try {
    if (full || !state.loaded) {
      const [status, bots] = await Promise.all([backend.status(), backend.bots()])
      if (gen !== generation) return
      state.speech = status.speech
      state.bots = bots
      if (status.rakazo !== 'ok') throw new Error(status.message ?? 'The relay can\'t reach Rakazo.')
    }
    const tasks = await backend.tasks()
    if (gen !== generation) return
    // Keep a followed task's fresher copy.
    const following = state.tasks.find(t => t.id === followingId)
    state.tasks = tasks.map(t => (following && t.id === following.id && following.updatedAt > t.updatedAt ? following : t))
    state.loaded = true
    state.error = undefined
    followIfNeeded()
  } catch (e) {
    if (gen !== generation) return
    state.error = message(e)
  }
  const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (state.error) setStatus(state.error, 'error')
  else if (state.demo) setStatus('Demo, sample bots', 'warn')
  else setStatus(`Connected, ${state.bots.length} bot${state.bots.length === 1 ? '' : 's'}, updated ${time}${state.speech ? '' : ', voice off'}`, 'ok')
  fillBotPicker()
  await paint()
}

let timers: ReturnType<typeof setInterval>[] = []
function startPolling() {
  for (const t of timers) clearInterval(t)
  void refresh(true)
  timers = [
    setInterval(() => void refresh(), TASKS_MS),
    setInterval(() => void refresh(true), BOTS_MS),
    setInterval(() => {
      if (state.tasks.some(t => t.status === 'working') && state.voice.kind === 'idle') void paint()
    }, TICK_MS),
  ]
}

// Follow the open chat's task with long-polls, so replies stream in.
let followingId: string | undefined
let followGen = 0

function followIfNeeded() {
  const r = state.route
  if (r.kind !== 'chat' || !r.taskId) return
  const t = chatTask(screenState(), r)
  if (!t || isSettled(t.status) || followingId === t.id) return
  void follow(t.id)
}

async function follow(id: string) {
  const gen = ++followGen
  followingId = id
  try {
    while (gen === followGen) {
      const r = state.route
      const t = state.tasks.find(x => x.id === id)
      if (r.kind !== 'chat' || r.taskId !== id || !t || isSettled(t.status)) return
      try {
        const next = await backend.task(id, t.updatedAt, FOLLOW_WAIT_SEC)
        if (gen !== followGen) return
        const asked = next.status === 'needs_input' && t.status !== 'needs_input'
        upsert(next)
        // A question comes at the end of the reply: show it.
        if (asked && state.route.kind === 'chat') state.route = { ...state.route, page: Infinity }
        if (state.voice.kind === 'idle' || state.voice.kind === 'notice') void paint()
      } catch (e) {
        if (e instanceof RelayError && e.status === 404) return
        await new Promise(r => setTimeout(r, 3000))
      }
    }
  } finally {
    if (gen === followGen) followingId = undefined
  }
}

// ---------- voice ----------

let recorder: Recorder | undefined
let holding = false
let listenTimer: ReturnType<typeof setInterval> | undefined
let voiceGen = 0

function setVoice(v: Voice) {
  state.voice = v
  void paint()
}
const notice = (text: string) => setVoice({ kind: 'notice', text })

type Target = { botId: string }
const target = (): Target | undefined => (state.route.kind === 'chat' ? { botId: state.route.botId } : undefined)

async function micOff() {
  if (listenTimer) clearInterval(listenTimer)
  listenTimer = undefined
  if (bridge) await bridge.audioControl(false).catch(() => false)
}

async function startListening(hold = false) {
  if (state.route.kind !== 'chat' || recorder) return
  if (!state.speech) return notice('Voice is off on your relay. Type on your phone instead, or turn voice on (see the setup steps).')
  if (!bridge) return notice('Voice needs the glasses. Type on your phone instead.')
  const t = chatTask(screenState(), state.route)
  if (t?.status === 'working') return notice(`${t.botName} is still working on this. Wait for it to finish, then reply.`)
  const gen = ++voiceGen
  recorder = new Recorder()
  holding = hold
  setVoice({ kind: 'listening', ms: 0, level: 0 })
  const ok = await bridge.audioControl(true, AudioInputSource.Glasses).catch(() => false)
  if (gen !== voiceGen) return
  if (!ok) {
    recorder = undefined
    return notice('Couldn\'t turn on the glasses\' microphone.')
  }
  listenTimer = setInterval(() => {
    if (state.voice.kind === 'listening' && recorder) setVoice({ kind: 'listening', ms: recorder.ms, level: recorder.level })
  }, LISTEN_PAINT_MS)
  // The demo can't hear you: it pretends you spoke for a moment.
  if (state.demo) setTimeout(() => { if (gen === voiceGen && recorder) void finishListening() }, 2500)
}

function onAudio(pcm: unknown) {
  if (!recorder) return
  const r = recorder.push(pcm)
  if (holding) return // the release decides
  if (r === 'done') void finishListening()
  else if (r === 'nothing') void cancelListening('I didn\'t hear anything.')
}

async function finishListening() {
  const rec = recorder
  const to = target()
  if (!rec || !to) return
  recorder = undefined
  const gen = ++voiceGen
  await micOff()
  if (gen !== voiceGen) return
  if (!state.demo && rec.ms < 400) return notice('That was too short. Tap, talk, then tap again.')
  setVoice({ kind: 'transcribing' })
  const t = chatTask(screenState(), state.route as Extract<Route, { kind: 'chat' }>)
  let text: string
  try {
    text = await backend.transcribe(rec.audio(), { botId: to.botId, answering: t?.status === 'needs_input' })
  } catch (e) {
    if (gen === voiceGen) notice(message(e))
    return
  }
  if (gen !== voiceGen) return
  if (!text) return notice('I didn\'t catch that.')
  if (state.confirmVoice) setVoice({ kind: 'confirm', text })
  else void send(text, to)
}

async function cancelListening(why?: string) {
  voiceGen++
  recorder = undefined
  await micOff()
  if (why) notice(why)
  else setVoice(IDLE)
}

// Sends to the bot's conversation: an answer if it asked something, a
// follow-up if its last task ended, or a new task.
async function send(text: string, to: Target): Promise<boolean> {
  const gen = ++voiceGen
  const backendGeneration = generation
  const onChat = () => state.route.kind === 'chat' && state.route.botId === to.botId
  if (onChat()) setVoice({ kind: 'sending', text })
  try {
    const last = latestFor(screenState(), to.botId)
    const task = last ? await backend.reply(last.id, text) : await backend.create(to.botId, text)
    if (generation !== backendGeneration) return false
    upsert(task)
    if (onChat()) {
      state.route = { kind: 'chat', botId: to.botId, taskId: task.id, page: 0 }
      if (gen === voiceGen) state.voice = IDLE
      void paint()
      followIfNeeded()
    }
    return true
  } catch (e) {
    if (generation !== backendGeneration) return false
    if (onChat() && gen === voiceGen) notice(message(e))
    setStatus(message(e), 'error')
    return false
  }
}

// ---------- navigation ----------

function go(route: Route) {
  if (recorder) void cancelListening()
  voiceGen++
  state.voice = IDLE
  state.route = route
  void paint()
  followIfNeeded()
  syncComposer()
}

function select(index: number) {
  const row = currentScreen().list?.rows[index]
  if (row) go(row.go)
}

function back() {
  const v = state.voice.kind
  if (v === 'listening') return void cancelListening()
  if (v === 'confirm' || v === 'notice' || v === 'transcribing') {
    voiceGen++
    return setVoice(IDLE)
  }
  const sc = currentScreen()
  if (sc.back) go(sc.back)
  else if (bridge) void bridge.shutDownPageContainer(1) // root page: system exit dialog
}

function tap() {
  const st = screenState()
  if (st.setup) return startDemo()
  if (state.route.kind !== 'chat' || !st.loaded) return void refresh(true)
  const v = state.voice
  if (v.kind === 'idle' || v.kind === 'notice') void startListening()
  else if (v.kind === 'listening') void finishListening()
  else if (v.kind === 'confirm') void send(v.text, target()!)
}

function turnPage(delta: number) {
  const r = state.route
  if (r.kind !== 'chat' || state.voice.kind !== 'idle') return
  const pages = chatPageCount(screenState())
  const from = Math.min(r.page, pages - 1)
  const page = Math.min(Math.max(0, from + delta), pages - 1)
  if (page !== from) {
    state.route = { ...r, page }
    void paint()
  }
}

// ---------- glasses events ----------

// CLICK_EVENT is 0 and protobuf drops zero fields, so a tap arrives with
// eventType undefined. Resolve the default only when the envelope exists.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

function listen(b: EvenAppBridge) {
  const unsubscribe = b.onEvenHubEvent(event => {
    if (event.audioEvent) {
      onAudio(event.audioEvent.audioPcm)
      return
    }
    if (event.menuItemClickEvent) {
      const id = event.menuItemClickEvent.itemID
      if (id === MENU.home) go(HOME)
      else if (id === MENU.tasks) go({ kind: 'tasks', page: 0 })
      else if (id === MENU.pin && state.route.kind === 'chat') void togglePin(state.route.botId)
      else if (id === MENU.refresh) void refresh(true)
      return
    }
    const list = eventTypeOf(event.listEvent)
    const text = eventTypeOf(event.textEvent)
    const sys = eventTypeOf(event.sysEvent)
    const any = (t: OsEventTypeList) => list === t || text === t || sys === t

    if (any(OsEventTypeList.DOUBLE_CLICK_EVENT)) {
      back()
    } else if (any(OsEventTypeList.LONG_PRESS_EVENT)) {
      if (state.route.kind === 'chat' && (state.voice.kind === 'idle' || state.voice.kind === 'notice')) void startListening(true)
    } else if (any(OsEventTypeList.LONG_PRESS_RELEASE_EVENT)) {
      if (holding && recorder) {
        holding = false
        void finishListening()
      }
    } else if (list === OsEventTypeList.CLICK_EVENT) {
      select(event.listEvent?.currentSelectItemIndex ?? 0)
    } else if (text === OsEventTypeList.CLICK_EVENT || (sys === OsEventTypeList.CLICK_EVENT && !currentScreen().list)) {
      tap()
    } else if (text === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
      turnPage(+1)
    } else if (text === OsEventTypeList.SCROLL_TOP_EVENT) {
      turnPage(-1)
    } else if (sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
      void micOff()
      for (const t of timers) clearInterval(t)
      unsubscribe()
    }
    // FOREGROUND_ENTER/EXIT fire when the system menu opens and closes over
    // the app, so they are not a signal to pause.
  })
}

// ---------- demo ----------

function useBackend(b: Backend) {
  generation++
  followGen++
  followingId = undefined
  if (recorder) void cancelListening()
  voiceGen++
  backend = b
  Object.assign(state, { route: HOME, bots: [], tasks: [], loaded: false, error: undefined, voice: IDLE })
}

function startDemo() {
  state.demo?.close()
  state.demoFavorites = []
  state.demo = new DemoBackend()
  useBackend(state.demo)
  placeSetup()
  startPolling()
}

function leaveDemo() {
  state.demo?.close()
  state.demo = undefined
  useBackend(new RelayBackend(state.settings))
}

// ---------- phone-side page ----------

const $ = (id: string) => document.getElementById(id)

function showPreview(sc: Screen) {
  const host = $('mirror')
  if (!host) return
  host.replaceChildren(renderPreview(sc))
  host.classList.toggle('tappable', !!sc.list || state.route.kind === 'chat')
  $('back')!.hidden = !sc.back
  const pages = sc.pages?.pages ?? 1
  $('paging')!.hidden = pages < 2
  if (sc.pages && pages > 1) {
    $('page-of')!.textContent = `${sc.pages.page + 1} / ${pages}`
    ;($('prev') as HTMLButtonElement).disabled = sc.pages.page === 0
    ;($('next') as HTMLButtonElement).disabled = sc.pages.page >= pages - 1
  }
}

function setStatus(text: string, kind: 'ok' | 'warn' | 'error' | 'idle' = 'idle') {
  const el = $('status')
  if (!el) return
  el.className = `status ${kind}`
  $('status-text')!.textContent = text
  el.title = text
}

// Before setup, the steps and the relay form come first and are open.
function placeSetup() {
  const setup = needsSetup()
  const demo = !!state.demo
  document.body.classList.toggle('setup', setup)
  document.body.classList.toggle('demo', demo)
  fillBotPicker()
  const relay = $('relay') as HTMLDetailsElement
  const before = setup && !demo ? $('demo-bar')! : $('version')!
  before.before($('steps')!, relay)
  relay.open = setup && !demo
}

function fillBotPicker() {
  const select = $('bot') as HTMLSelectElement | null
  if (!select) return
  const ids = JSON.stringify(state.bots)
  const list = $('favorites')!
  $('pins')!.hidden = !state.loaded || !state.bots.length
  if (list.dataset.ids !== ids) {
    list.replaceChildren(...state.bots.map(bot => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = bot.space ? bot.name + ' · ' + bot.space : bot.name
      button.addEventListener('click', () => void togglePin(bot.id))
      return button
    }))
    list.dataset.ids = ids
  }
  state.bots.forEach((bot, i) => {
    const rank = pins().indexOf(bot.id)
    const button = list.children[i] as HTMLButtonElement
    button.setAttribute('aria-pressed', String(rank >= 0))
    button.dataset.action = rank < 0 ? 'Pin' : 'Pinned ' + (rank + 1)
  })
  if (select.dataset.ids !== ids) {
    select.replaceChildren(...state.bots.map(b => new Option(b.space ? `${b.name} (${b.space})` : b.name, b.id)))
    select.dataset.ids = ids
  }
  $('compose')!.hidden = !state.loaded || !state.bots.length
  syncComposer()
}

function syncComposer() {
  const select = $('bot') as HTMLSelectElement | null
  if (select && state.route.kind === 'chat') select.value = state.route.botId
  const t = state.route.kind === 'chat' ? chatTask(screenState(), state.route) : undefined
  const button = $('send') as HTMLButtonElement | null
  if (button) button.textContent = t?.status === 'needs_input' ? 'Answer' : 'Send'
}

async function copyCommand() {
  const button = $('copy')!
  let ok = false
  try {
    await navigator.clipboard.writeText(INSTALL_COMMAND)
    ok = true
  } catch {
    const range = document.createRange()
    range.selectNodeContents($('command')!)
    const selection = getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    try { ok = document.execCommand('copy') } catch { /* stays selected */ }
    if (ok) selection?.removeAllRanges()
  }
  button.textContent = ok ? 'Copied' : 'Selected, copy it by hand'
  setTimeout(() => { button.textContent = 'Copy command' }, 2500)
}

function bindPhoneUi() {
  $('version')!.textContent = `Errand ${__APP_VERSION__}`
  const host = $('relay-host')!
  const showHost = () => {
    try { host.textContent = new URL(state.settings.url).host } catch { host.textContent = 'not set' }
  }
  showHost()
  placeSetup()
  $('command')!.textContent = INSTALL_COMMAND
  $('copy')!.addEventListener('click', () => void copyCommand())
  $('demo-start')!.addEventListener('click', () => { startDemo(); scrollTo(0, 0) })
  $('demo-exit')!.addEventListener('click', () => {
    leaveDemo()
    placeSetup()
    startPolling()
  })

  const form = $('settings') as HTMLFormElement
  const url = form.elements.namedItem('url') as HTMLInputElement
  const token = form.elements.namedItem('token') as HTMLInputElement
  url.value = state.settings.url
  token.value = state.settings.token
  form.addEventListener('submit', async e => {
    e.preventDefault()
    const next = { url: normalizeUrl(url.value), token: token.value.trim() }
    if (!!next.url !== !!next.token) return setStatus('Enter both the relay URL and token.', 'error')
    if (next.url !== state.settings.url || next.token !== state.settings.token) {
      state.favorites = []
      await save('favorites', '[]')
    }
    state.settings = next
    await save('relayUrl', state.settings.url)
    await save('relayToken', state.settings.token)
    url.value = state.settings.url
    if (state.demo) state.demo.close()
    state.demo = undefined
    useBackend(new RelayBackend(state.settings))
    showHost()
    placeSetup()
    if (!needsSetup()) { setStatus('Saved, connecting...'); scrollTo(0, 0) }
    startPolling()
  })

  const confirm = $('confirm') as HTMLInputElement
  confirm.checked = state.confirmVoice
  confirm.addEventListener('change', () => {
    state.confirmVoice = confirm.checked
    void save('confirmVoice', confirm.checked ? '1' : '0')
  })

  // Typing instead of talking: goes to the picked bot, and the glasses follow.
  const composeForm = $('compose') as HTMLFormElement
  const input = $('input') as HTMLTextAreaElement
  composeForm.addEventListener('submit', async e => {
    e.preventDefault()
    const botId = ($('bot') as HTMLSelectElement).value
    const text = input.value.trim()
    if (!botId || !text) return
    if (state.route.kind !== 'chat' || state.route.botId !== botId) {
      go({ kind: 'chat', botId, taskId: latestFor(screenState(), botId)?.id, page: 0 })
    }
    const button = $('send') as HTMLButtonElement
    button.disabled = true
    if (await send(text, { botId })) input.value = ''
    button.disabled = false
  })
  ;($('bot') as HTMLSelectElement).addEventListener('change', e => {
    const botId = (e.target as HTMLSelectElement).value
    go({ kind: 'chat', botId, taskId: latestFor(screenState(), botId)?.id, page: 0 })
  })

  // Tapping the mirror acts like tapping the glasses.
  $('mirror')!.addEventListener('click', e => {
    const sc = currentScreen()
    const canvas = (e.currentTarget as HTMLElement).querySelector('canvas')
    if (!canvas) return
    if (!sc.list) return tap()
    const box = canvas.getBoundingClientRect()
    const y = ((e.clientY - box.top) / box.height) * SCREEN.height
    const row = Math.floor((y - BODY_Y) / LIST_ROW_H)
    if (row >= 0 && row < sc.list.rows.length) select(row)
  })
  $('back')!.addEventListener('click', back)
  $('prev')!.addEventListener('click', () => turnPage(-1))
  $('next')!.addEventListener('click', () => turnPage(1))
}

async function connectBridge(ms = 2500): Promise<EvenAppBridge | undefined> {
  return Promise.race([waitForEvenAppBridge(), new Promise<undefined>(r => setTimeout(r, ms))])
}

async function main() {
  bridge = await connectBridge()
  state.settings.url = (await load('relayUrl')) || state.settings.url
  state.settings.token = (await load('relayToken')) || state.settings.token
  state.confirmVoice = (await load('confirmVoice')) === '1'
  try {
    const ids: unknown = JSON.parse(await load('favorites') || '[]')
    if (Array.isArray(ids)) state.favorites = [...new Set(ids.filter(id => typeof id === 'string'))]
  } catch { /* Ignore malformed preferences. */ }
  backend = new RelayBackend(state.settings)
  bindPhoneUi()
  if (bridge) {
    await paint() // creates the startup page
    listen(bridge)
  } else {
    setStatus('Browser preview (no glasses connected)', 'warn')
  }
  startPolling()
}

void main()
