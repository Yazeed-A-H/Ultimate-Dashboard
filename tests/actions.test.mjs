// Confirmed actions: which row offers what (pure), and the click -> confirm -> one request flow on the REAL card code, drawn by a tiny
// renderer below. The Hermes SDK and React are stubs: nothing here can reach a running Hermes.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import { transformSync } from 'esbuild'
import { cronAction, holdsQueue, isUnknownMethod, laneWorker, sessionAction, workerAction } from '../src/state/actions.js'
import { FLAT } from '../src/ui/i18n.js'

// ---------- stubs ----------
const G = globalThis.__a = { q: {}, card: {}, sent: [], toasts: [], refetched: [], hooks: new Map(), seen: new Set(), at: '', n: 0, FLAT, lang: 'en', answer: async () => ({}), state: {}, status: async () => ({ version: '1.1.1' }) }
const ui = new URL('../src/ui/', import.meta.url)
const names = new Set(fs.readdirSync(ui).flatMap(f => [...fs.readFileSync(new URL(f, ui), 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from '@hermes\/plugin-sdk'/g)]).flatMap(m => m[1].split(',').map(x => x.trim()).filter(Boolean)))
const SPECIAL = {
  atom: 'v => { let x = v; return { get: () => x, set: n => { x = n }, listen: () => () => {} } }', useValue: 'a => a.get()', cn: '(...a) => a.filter(Boolean).join(" ")',
  useQuery: 'o => G.q[o.queryKey[1]] || { isPending: true, fetchStatus: "idle" }', useI18n: '() => ({ locale: G.lang })', usePluginI18n: '() => (k, v) => { const s = G.FLAT[G.lang][k]; return typeof s === "function" ? s(v) : s ?? k }',
  useQueryClient: '() => ({ invalidateQueries: async o => { G.refetched.push(o.queryKey[1]) }, getQueryData: k => G.q[k[1]]?.data })',
  host: '{ request: (method, params, ms) => { G.sent.push([method, params, ms]); return G.answer(method, params) }, notify: m => G.toasts.push([m.kind, m.message]), status: () => G.status(), get state() { return G.state }, openSession() {}, navigate() {} }'
}
const STUB = {
  '@hermes/plugin-sdk': 'const G = globalThis.__a\n' + [...names].map(n => `export const ${n} = ${SPECIAL[n] || JSON.stringify(n)}`).join('\n'),
  react: `const G = globalThis.__a
const slot = init => { const k = G.at + '#' + G.n++; G.seen.add(k); if (!G.hooks.has(k)) G.hooks.set(k, init()); return k }
export const useState = v => { const k = slot(() => (typeof v === 'function' ? v() : v)); return [G.hooks.get(k), n => G.hooks.set(k, typeof n === 'function' ? n(G.hooks.get(k)) : n)] }
export const useRef = v => G.hooks.get(slot(() => ({ current: v })))
export const useEffect = () => {}, useMemo = f => f(), useCallback = f => f, createContext = () => ({}), useContext = () => G.card, Children = { toArray: c => [c].flat(9).filter(x => x != null && typeof x !== 'boolean') }`,
  'react/jsx-runtime': 'export const Fragment = "Fragment"; export const jsx = (type, props, key) => ({ type, props, key }), jsxs = jsx'
}
registerHooks({
  resolve: (spec, ctx, next) => (STUB[spec] ? { url: 'ht-stub:' + spec, shortCircuit: true } : next(spec, ctx)),
  load(url, ctx, next) {
    if (url.startsWith('ht-stub:')) return { format: 'module', shortCircuit: true, source: STUB[url.slice(8)] }
    return url.endsWith('.jsx') ? { format: 'module', shortCircuit: true, source: transformSync(fs.readFileSync(new URL(url), 'utf8'), { loader: 'jsx', jsx: 'automatic' }).code } : next(url, ctx)
  }
})
globalThis.document = { activeElement: null, documentElement: {} }
const { R, $doc } = await import('../src/ui/runtime.js')
const { createStore } = await import('../src/state/store.js')
const cards = await import('../src/ui/cards.jsx')
R.ctx = { source: 't', setTimeout: () => () => {} }

// ---------- a renderer: every element on screen as { type, props, text, up }; a closed dialog has no children ----------
function draw(el, at, up, out) {
  if (el == null || typeof el === 'boolean') return ''
  if (Array.isArray(el)) return el.map((e, i) => draw(e, `${at}/${e?.key ?? i}`, up, out)).join('')
  if (typeof el !== 'object') return String(el)
  if (typeof el.type === 'function') { G.at = at + '/' + el.type.name; G.n = 0; return draw(el.type(el.props), at + '/' + el.type.name, up, out) }
  const node = { type: el.type, props: el.props, up }
  out.push(node)
  if (el.type === 'Dialog' && !el.props.open) return ''
  return node.text = draw(el.props.children, at + '/' + el.type, node, out)
}
let card
// Like React, a component that is not drawn any more loses its state.
const screen = () => { const out = []; G.seen.clear(); G.at = 'card'; G.n = 0; draw(card().body, 'body', null, out); for (const k of G.hooks.keys()) if (!G.seen.has(k)) G.hooks.delete(k); return out }
const buttons = () => screen().filter(n => n.type === 'Button' && !inDialog(n))
const inDialog = n => { for (let p = n; p; p = p.up) if (p.type === 'Dialog') return true; return false }
const dialog = () => screen().filter(n => n.type === 'Dialog' && n.props.open)
const inside = text => screen().find(n => n.type === 'Button' && inDialog(n) && n.text === text)
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)) }
const has = data => ({ data, isSuccess: true, dataUpdatedAt: 1 })
function show(fn, size, data, options = {}) {
  card = fn
  G.card = { size, range: '7d', show: () => true, card: { id: 'x', options } }
  G.q = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, has(v)]))
}
const plain = s => s.replace(/[\u2068\u2069]/g, '')
beforeEach(() => {
  $doc.set(createStore().get())
  Object.assign(G, { sent: [], toasts: [], refetched: [], hooks: new Map(), lang: 'en', answer: async () => ({ success: true }), state: {}, status: async () => ({ version: '1.1.1' }) })
})

// ---------- routines ----------
const job = o => ({ job_id: 'j1', name: 'Morning brief', schedule: '0 9 * * *', enabled: true, state: 'scheduled', ...o })

test('a routine offers Pause while it is on, Resume while it is paused, nothing when it has finished, is internal or has no id', () => {
  assert.deepEqual(cronAction(job()), { kind: 'pause', method: 'cron.manage', params: { action: 'pause', name: 'j1' } })
  assert.deepEqual(cronAction(job({ enabled: false, state: 'paused' })), { kind: 'resume', method: 'cron.manage', params: { action: 'resume', name: 'j1' } })
  assert.equal(cronAction(job({ enabled: false, state: undefined })).kind, 'resume')
  for (const state of ['completed', 'error']) for (const enabled of [true, false]) assert.equal(cronAction(job({ state, enabled })), null, state)
  assert.equal(cronAction(job({ name: 'hermes-mobile-device-access-0a1b2c3d', schedule: 'once in 1m' })), null)
  assert.equal(cronAction(job({ job_id: undefined })), null); assert.equal(cronAction(job({ job_id: 'unknown' })), null) // what Hermes lists for a job without an id
})

test('Scheduled jobs: the button is on rows at Large and Full width, not at Medium', () => {
  for (const [size, n] of [['m', 0], ['l', 2], ['xl', 2]]) {
    show(cards.Cron, size, { cron: [job(), job({ job_id: 'j2', name: 'Weekly', enabled: false, state: 'paused' }), job({ job_id: 'j3', name: 'Done', enabled: false, state: 'completed' })] })
    assert.equal(buttons().length, n, size)
  }
  assert.deepEqual(buttons().map(b => plain(b.props['aria-label'])).sort(), ['Pause Morning brief', 'Resume Weekly'])
  assert.deepEqual(buttons().map(b => b.text).sort(), ['Pause', 'Resume'])
})

for (const [kind, over, question] of [['Pause', {}, 'Pause "Morning brief"?'], ['Resume', { enabled: false, state: 'paused' }, 'Resume "Morning brief"?']]) {
  test(`${kind}: nothing is sent by the click or by Cancel; the confirm sends exactly one request, then the list is read again`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
    show(cards.Cron, 'l', { cron: [job(over)] })
    buttons()[0].props.onClick()
    assert.equal(dialog().length, 1); assert.equal(plain(screen().find(n => n.type === 'DialogTitle').text), question)
    assert.equal(G.sent.length, 0)
    inside('Cancel').props.onClick(); await settle()
    assert.equal(dialog().length, 0); assert.equal(G.sent.length, 0)

    buttons()[0].props.onClick(); t.mock.timers.tick(2000)
    const ok = inside(kind).props.onClick
    ok(); ok(); await settle()
    assert.deepEqual(G.sent, [['cron.manage', { action: kind.toLowerCase(), name: 'j1' }, 30e3]])
    assert.equal(dialog().length, 0)
    assert.deepEqual(G.refetched, ['cron']); assert.equal(G.toasts[0][0], 'success')
  })
}

test('a refusal inside a normal answer ({ success: false, error }) is shown as an error, never as done', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  G.answer = async () => ({ success: false, error: 'Cannot resume: one-shot time is in the past' })
  show(cards.Cron, 'xl', { cron: [job({ enabled: false, state: 'paused' })] })
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Resume').props.onClick(); await settle()
  assert.equal(G.toasts.length, 1); assert.equal(G.toasts[0][0], 'error'); assert.match(G.toasts[0][1], /one-shot time is in the past/)
})

test('while a request is on its way the button is off and a second click opens nothing', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  let done; G.answer = () => new Promise(r => { done = r })
  show(cards.Cron, 'l', { cron: [job()] })
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Pause').props.onClick(); await settle()
  assert.equal(buttons()[0].props['aria-disabled'], true)
  buttons()[0].props.onClick(); assert.equal(dialog().length, 0)
  done({ success: true }); await settle()
  assert.equal(buttons()[0].props['aria-disabled'], undefined); assert.equal(G.sent.length, 1)
})

// ---------- stop ----------
const chat = o => ({ id: 's1', session_key: 's1', title: 'Refactor', status: 'working', last_active: 1, ...o })
const child = o => ({ subagent_id: 'sa-0-aa', parent_id: null, depth: 0, goal: 'Read the docs', task_index: 0, delegation_id: 'deleg_0a1b2c3d', status: 'running', started_at: 1, owner_agent_session_id: 's1', ...o })
const atoms = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { get: () => v }]))

test('Stop is offered for a chat whose turn runs, never for another status, a stored row or the chat this window has open', () => {
  assert.deepEqual(sessionAction(chat()), { kind: 'stopChat', method: 'session.interrupt', params: { session_id: 's1' } })
  assert.equal(sessionAction(chat({ status: 'streaming' })).kind, 'stopChat')
  for (const status of ['idle', 'waiting', 'starting', 'resuming', undefined]) assert.equal(sessionAction(chat({ status })), null, String(status))
  assert.equal(sessionAction(chat(), [null, 's1']), null)
  assert.equal(sessionAction(chat({ id: 'live-7', session_key: 's1' }), ['s1']), null) // an older gateway: `id` is the live id, session_key the stored one
  assert.equal(sessionAction(chat({ id: 'live-7', session_key: undefined }), [undefined, null]).params.session_id, 'live-7') // no key and no open chat do not match each other
})

test('Stop for a Worker names the chat that owns it; a Worker of a Worker goes through the chat at the top', () => {
  assert.deepEqual(workerAction(child(), [child()]), { kind: 'stopWorker', method: 'subagent.interrupt', params: { session_id: 's1', subagent_id: 'sa-0-aa' } })
  const deep = child({ subagent_id: 'sa-0-bb', parent_id: 'sa-0-aa', depth: 1, owner_agent_session_id: 'session-of-the-worker' })
  assert.deepEqual(workerAction(deep, [child(), deep]).params, { session_id: 's1', subagent_id: 'sa-0-bb' })
  assert.equal(workerAction(deep, [deep]), null) // its parent is not listed: no chat to name
  const loop = child({ parent_id: 'sa-0-aa' }); assert.equal(workerAction(loop, [loop]), null)
  for (const o of [{ status: 'queued' }, { status: undefined }, { subagent_id: undefined }, { owner_agent_session_id: null }]) assert.equal(workerAction(child(o), [child(o)]), null, JSON.stringify(o))
})

test('a Live tasks lane finds its Worker by batch and task number; without a number (0.23) by its goal, and never by a guess', () => {
  const lane = { key: 'deleg_0a1b2c3d:1', index: 1, title: 'Write tests' }, a = child(), b = child({ subagent_id: 'sa-1-bb', task_index: 1, goal: 'Write tests' })
  assert.equal(laneWorker(lane, [a, b]), b)
  assert.equal(laneWorker(lane, [a]), undefined)
  assert.equal(laneWorker(lane, [{ ...b, delegation_id: 'deleg_ffffffff' }]), undefined)
  const old = [a, b].map(({ task_index, ...x }) => x)
  assert.equal(laneWorker(lane, old), old[1])
  assert.equal(laneWorker(lane, [old[1], { ...old[1], subagent_id: 'twin' }]), undefined)
})

test('hold_queue only for Hermes 1.0 and later', () => {
  for (const v of ['1.0.0', '1.1.1', 'v2.0', '10.0.0']) assert.equal(holdsQueue(v), true, v)
  for (const v of ['0.23.0', '0.99.1', '', undefined, 'dev']) assert.equal(holdsQueue(v), false, String(v))
})

const liveData = { available: true, running: true, at: 100, mains: [{ id: 's1', title: 'Refactor', steps: 1, turn_at: 10, now: { at: 20, tools: ['delegate_task'] }, last: [] }], groups: [{ id: 'deleg_0a1b2c3d', parent: 's1', started: 12, running: true, tasks: [
  { index: 0, goal: 'Read the docs', model: 'm', status: 'running', started: 12, ended: null, steps: 1, now: null, last: [] },
  { index: 1, goal: 'Write tests', model: 'm', status: 'completed', started: 12, ended: 30, steps: 1, now: null, last: [] }] }] }
const CARDS = {
  Sessions: [cards.RecentSessions, () => ({ sessions: [{ id: 's9', title: 'Yesterday', last_active: Date.now() / 1e3, message_count: 2 }], active: [chat(), chat({ id: 's2', session_key: 's2', title: 'Mine' }), chat({ id: 's3', status: 'waiting' })] })],
  Workers: [cards.Workers, () => ({ delegation: { active: [child()] }, workers: { workers: [{ id: 'w1', parent_session_id: 's1', title: 'Old', started_at: 1, ended_at: 2 }, { id: 'w2', parent_session_id: 's5', title: 'Still open', started_at: 1, ended_at: null }] } })],
  Live: [cards.Live, () => ({ live: liveData, active: [chat()], delegation: { active: [child()] } })]
}

test('a finished one-time routine shows how it ended, not "Paused" (it has no Resume), and is not listed among the problems', () => {
  const done = job({ job_id: 'j3', name: 'Once', schedule: 'once at 2026-12-25 08:38', enabled: false, state: 'completed', last_status: 'ok', next_run_at: null }), off = job({ job_id: 'j2', name: 'Weekly', enabled: false, state: 'paused' })
  show(cards.Cron, 'l', { cron: [done, job({ next_run_at: '2026-12-26T07:00:00Z' }), off] })
  const rows = screen().filter(n => n.type === 'li').map(n => plain(n.text))
  assert.deepEqual(rows.map(r => /Paused/.test(r)), [true, false, false]); assert.match(rows[0], /^Weekly/); assert.match(rows[2], /^Once.*OK/)
})

test('Stop buttons: only on running rows, and not at Medium', () => {
  G.state = atoms({ activeSessionId: 's2', focusedSessionId: 's2', focusedStoredSessionId: 's2' })
  for (const [name, size, labels] of [['Sessions', 'm', []], ['Sessions', 'l', ['Stop Refactor']], ['Sessions', 'xl', ['Stop Refactor']], ['Workers', 'l', ['Stop Read the docs']], ['Live', 'l', ['Stop Read the docs']]]) {
    show(CARDS[name][0], size, CARDS[name][1]())
    assert.deepEqual(buttons().map(b => plain(b.props['aria-label'])), labels, `${name} ${size}`)
    for (const b of buttons()) for (let p = b.up; p; p = p.up) assert.notEqual(p.type, 'button', 'a button inside the row button')
  }
})

for (const [name, sent, again] of [
  ['Sessions', ['session.interrupt', { session_id: 's1', hold_queue: true }, 30e3], ['active', 'sessions', 'live', 'delegation']],
  ['Workers', ['subagent.interrupt', { session_id: 's1', subagent_id: 'sa-0-aa' }, 30e3], ['delegation', 'workers', 'live']],
  ['Live', ['subagent.interrupt', { session_id: 's1', subagent_id: 'sa-0-aa' }, 30e3], ['delegation', 'workers', 'live']]
]) {
  test(`Stop on ${name}: nothing before the confirm, exactly one request after it, then the rows are read again`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
    G.answer = async () => ({ found: true })
    G.state = atoms({ activeSessionId: 's2', focusedSessionId: 's2', focusedStoredSessionId: 's2' })
    show(CARDS[name][0], 'l', CARDS[name][1]())
    buttons()[0].props.onClick(); inside('Cancel').props.onClick(); await settle()
    buttons()[0].props.onClick(); t.mock.timers.tick(2000)
    assert.equal(G.sent.length, 0)
    const b = inside('Stop'); assert.equal(b.props.variant, 'destructive')
    b.props.onClick(); b.props.onClick(); await settle()
    assert.deepEqual(G.sent, [sent]); assert.deepEqual(G.refetched, again); assert.equal(G.toasts[0][0], 'success')
  })
}

test('a Stop is read once more after 2 s: Hermes can still list the stopped Worker when the first read arrives; Pause is not', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  const later = [], was = R.ctx.setTimeout; R.ctx.setTimeout = (f, ms) => { later.push([f, ms]); return () => {} }
  G.answer = async () => ({ found: true, success: true })
  show(cards.Workers, 'l', CARDS.Workers[1]())
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Stop').props.onClick(); await settle()
  assert.deepEqual([G.refetched, later.map(x => x[1])], [['delegation', 'workers', 'live'], [2000]])
  later[0][0](); assert.deepEqual(G.refetched.slice(3), ['delegation', 'workers', 'live']); assert.equal(G.sent.length, 1)
  later.length = 0; show(cards.Cron, 'l', { cron: [job()] })
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Pause').props.onClick(); await settle()
  assert.equal(later.length, 0); R.ctx.setTimeout = was
})

test('Hermes 0.23, or a version it does not tell in time: the chat is stopped without hold_queue', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  R.ctx.setTimeout = f => { setImmediate(f); return () => {} }
  for (const status of [async () => ({ version: '0.23.0' }), async () => { throw new Error('no') }, () => new Promise(() => {})]) {
    Object.assign(G, { sent: [], hooks: new Map(), status })
    show(...[CARDS.Sessions[0], 'l', CARDS.Sessions[1]()])
    buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Stop').props.onClick(); await settle()
    assert.deepEqual(G.sent.map(s => s[1]), [{ session_id: 's1' }])
  }
})

test('a Worker that ended meanwhile ({ found: false }) is said, not called stopped', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  G.answer = async () => ({ found: false, subagent_id: 'sa-0-aa' })
  show(cards.Workers, 'xl', CARDS.Workers[1]())
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Stop').props.onClick(); await settle()
  assert.deepEqual(G.toasts, [['warning', FLAT.en['do.gone']]])
})

test('a row that stops running takes its open question with it, and the question does not come back with the next turn', () => {
  const data = CARDS.Sessions[1]()
  show(cards.RecentSessions, 'l', data)
  buttons()[0].props.onClick(); assert.equal(dialog().length, 1)
  G.q.active = has([chat({ status: 'idle' })]); assert.equal(dialog().length, 0)
  G.q.active = has([chat()]); assert.equal(dialog().length, 0)
})

// ---------- safety, for all of them ----------
test('two Workers of one batch: a question belongs to its own Worker and closes when that one ends', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  G.answer = async () => ({ found: true })
  const a = child(), b = child({ subagent_id: 'sa-1-bb', task_index: 1, goal: 'Write tests' }), rows = active => { G.q.delegation = has({ active }) }
  show(cards.Workers, 'l', CARDS.Workers[1]()); rows([a, b])
  buttons()[0].props.onClick()
  assert.deepEqual(dialog().length, 1)
  rows([b]); assert.equal(dialog().length, 0) // the other one moved up into its place
  rows([a, b]); buttons()[1].props.onClick()
  assert.equal(plain(screen().find(n => n.type === 'DialogTitle' && n.text).text), 'Stop the Worker "Write tests"?')
  rows([b]); t.mock.timers.tick(2000); inside('Stop').props.onClick(); await settle()
  assert.deepEqual(G.sent.map(s => s[1].subagent_id), ['sa-1-bb'])
})

test('a double click cannot confirm by accident: a confirm in the first moment is ignored and the question stays', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  show(cards.Cron, 'l', { cron: [job()] })
  buttons()[0].props.onClick(); t.mock.timers.tick(200); inside('Pause').props.onClick(); await settle()
  assert.equal(G.sent.length, 0); assert.equal(dialog().length, 1)
  t.mock.timers.tick(600); inside('Pause').props.onClick(); await settle()
  assert.equal(G.sent.length, 1)
})

test('the question opens on Cancel, so a held Enter key cannot run through it; the other dialogs keep opening on their confirm', () => {
  show(cards.Cron, 'l', { cron: [job()] })
  buttons()[0].props.onClick()
  const focused = []
  for (const text of ['Cancel', 'Pause']) { const b = inside(text); if (b.props.ref) b.props.ref.current = { focus: () => focused.push(text) } }
  screen().find(n => n.type === 'DialogContent').props.onOpenAutoFocus({ preventDefault() {} })
  assert.deepEqual(focused, ['Cancel'])
})

test('a failure is shown in the words of the host and the row stays as it is', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  G.answer = async () => { throw new Error('request timed out: session.interrupt') }
  show(cards.RecentSessions, 'l', CARDS.Sessions[1]())
  G.q.active = has([chat()])
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Stop').props.onClick(); await settle()
  assert.equal(G.toasts.length, 1); assert.equal(G.toasts[0][0], 'error'); assert.match(G.toasts[0][1], /timed out/)
  assert.equal(G.sent.length, 1); assert.equal(buttons().length, 1) // not sent again by itself, and the button is still there
})

test('isUnknownMethod reads the JSON-RPC code, or the words when the code was lost', () => {
  assert.equal(isUnknownMethod(Object.assign(new Error('x'), { code: -32601 })), true)
  assert.equal(isUnknownMethod(new Error('unknown method: subagent.interrupt — not available on this Hermes backend')), true)
  for (const e of [new Error('unknown cron action: pause'), Object.assign(new Error('not_found'), { code: 4001 }), null]) assert.equal(isUnknownMethod(e), false)
})

test('Arabic: the question, both buttons and the label are Arabic and name the row', () => {
  G.lang = 'ar'
  show(cards.Cron, 'xl', { cron: [job()] })
  buttons()[0].props.onClick()
  assert.equal(plain(screen().find(n => n.type === 'DialogTitle').text), 'إيقاف «Morning brief» مؤقتًا؟')
  assert.ok(inside('إيقاف مؤقت') && inside('إلغاء'))
  assert.equal(plain(buttons()[0].props['aria-label']), 'إيقاف Morning brief مؤقتًا')
})

test('the four methods are sent from actions.jsx only, by one call', () => {
  const src = Object.fromEntries(fs.readdirSync(ui).map(f => [f, fs.readFileSync(new URL(f, ui), 'utf8')]))
  assert.equal((src['actions.jsx'].match(/host\.request\(/g) || []).length, 1)
  for (const [f, s] of Object.entries(src)) if (f !== 'actions.jsx') assert.doesNotMatch(s, /session\.interrupt|subagent\.interrupt|cron\.submit|action: '(pause|resume|remove|add)'/, f)
})

// Last: the answer is remembered until Hermes reloads the plugin.
test('a host that does not know the method: one message, then that button is gone and the others stay', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 })
  G.answer = async () => { throw Object.assign(new Error('unknown method: subagent.interrupt — not available on this Hermes backend'), { code: -32601 }) }
  show(cards.Workers, 'l', CARDS.Workers[1]())
  buttons()[0].props.onClick(); t.mock.timers.tick(2000); inside('Stop').props.onClick(); await settle()
  assert.deepEqual(G.toasts, [['warning', FLAT.en['do.unknown']]])
  assert.equal(buttons().length, 0)
  show(cards.Live, 'l', CARDS.Live[1]()); assert.equal(buttons().length, 0)
  show(cards.Cron, 'l', { cron: [job()] }); assert.equal(buttons().length, 1)
})
