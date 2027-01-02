// Quiet mode ("Show only when needed"). First the rules as pure functions, then the page itself: src/ bundled in memory and drawn on a stub
// host, as in shell.test.mjs, but here the stub keeps hook state and runs effects and their cleanups, so a second draw sees what the first did.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { build } from 'esbuild'
import { options, root } from '../tools/build-options.mjs'
import { FLAT, FLAT_REDESIGN } from '../src/ui/i18n.js'
import { CARDS, hasOption } from '../src/state/cards.js'
import { modelLabel } from '../src/state/format.js'
import { all, approvalsQuiet, ask, cronQuiet, gatewayQuiet, inboxQuiet, jobResultQuiet, liveQuiet, machineQuiet, mcpQuiet, memoryQuiet, usageQuiet, workersQuiet } from '../src/state/quiet.js'

// ---------- the answer for one query ----------
const loading = { data: undefined, isLoading: true, isPending: true, fetchStatus: 'fetching' }
test('ask: the rule answers for data; before the first answer it is "wait"', () => {
  assert.equal(ask({ data: [] }, () => true), true)
  assert.equal(ask({ data: [1] }, () => false), false)
  assert.equal(ask(loading, () => true), 'wait')
  assert.equal(ask({ data: undefined, isPending: true, fetchStatus: 'fetching' }, () => true), 'wait')
})

test('ask: a problem is never hidden (error, not available, backend off, no data while idle, stale data)', () => {
  assert.equal(ask({ data: undefined, error: new Error('x') }, () => true), false, 'error')
  assert.equal(ask({ data: [], error: new Error('x') }, () => true), false, 'a failed refetch over old data')
  assert.equal(ask({ ...loading, error: new Error('x') }, () => true), false, 'an error beside a loading half')
  assert.equal(ask({ data: { available: false } }, () => true), false, 'not available')
  assert.equal(ask({ data: [] }, () => true, true), false, 'backend off')
  assert.equal(ask({ data: undefined, isPending: true, fetchStatus: 'idle' }, () => true), false, 'disabled: no data, not loading')
  assert.equal(ask({ data: undefined, isPending: true, fetchStatus: 'paused' }, () => true), false, 'offline: no data, not loading')
})

test('ask: a list kept from the previous key is not an answer, unless it shows a problem', () => {
  assert.equal(ask({ data: [], isPlaceholderData: true }, () => true), 'wait')
  assert.equal(ask({ data: [1], isPlaceholderData: true }, () => false), false)
})

test('all: one "draw" wins, then "wait"', () => {
  assert.equal(all(true, true), true); assert.equal(all(true, 'wait'), 'wait'); assert.equal(all('wait', false), false)
})

// ---------- the rule of each card ----------
test('approvals: drawn with at least one row', () => {
  assert.equal(approvalsQuiet([]), true); assert.equal(approvalsQuiet([{}]), false)
})

test('cron: a failed job or delivery; paused, queued and unverified do not count', () => {
  const now = Date.parse('2027-01-01T12:00:00Z'), job = more => ({ name: 'n', enabled: true, schedule: 'every 5m', last_status: 'ok', next_run_at: '2027-01-01T13:00:00Z', ...more })
  const quiet = more => cronQuiet([job(more)], now)
  assert.equal(cronQuiet([], now), true); assert.equal(quiet({}), true); assert.equal(quiet({ last_status: undefined }), true, 'never ran')
  for (const more of [{ last_status: 'error' }, { last_status: 'interrupted' }, { last_status: 'delivery_failed' }, { last_delivery_error: 'x' }, { last_fire_error: 'x' }, { last_status: 'delivery_queued', last_error: 'x' }]) assert.equal(quiet(more), false, JSON.stringify(more))
  assert.equal(quiet({ enabled: false, state: 'completed', last_delivery_error: 'x' }), false, 'a finished one-time job whose delivery failed')
  for (const more of [{ state: 'paused', last_status: 'error' }, { enabled: false, last_delivery_error: 'x' }, { last_status: 'delivery_queued' }, { last_delivery_unverified: true }]) assert.equal(quiet(more), true, JSON.stringify(more))
  assert.equal(quiet({ schedule: 'once in 1m', next_run_at: null, last_status: 'error', last_run_at: '2026-12-01T00:00:00Z' }), true, 'an old one-shot is history, as in Health')
})

test('cron: an old one-time job stops counting for a failed delivery, as it does for a failed run', () => {
  const now = Date.parse('2027-01-01T12:00:00Z'), once = age => ({ name: 'n', schedule: 'once in 1m', enabled: false, state: 'completed', last_status: 'ok', next_run_at: null, last_run_at: new Date(now - age * 864e5).toISOString() })
  for (const more of [{ last_delivery_error: 'x' }, { last_fire_error: 'x' }, { last_status: 'delivery_failed' }]) {
    assert.equal(cronQuiet([{ ...once(1), ...more }], now), false, 'recent: ' + JSON.stringify(more))
    assert.equal(cronQuiet([{ ...once(8), ...more }], now), true, 'old: ' + JSON.stringify(more))
  }
})

// ---------- a job that did not run on time ----------
test('cron: an overdue job is a problem; paused, it is not', () => {
  const job = { name: 'n', enabled: true, schedule: 'every 5m', last_status: 'ok', overdue: true }
  assert.equal(cronQuiet([job]), false); assert.equal(cronQuiet([{ ...job, overdue: undefined }]), true); assert.equal(cronQuiet([{ ...job, state: 'paused' }]), true)
})

test('usage: a window at the threshold, or a printed "limit" pace line at this size', () => {
  const now = Date.parse('2027-01-01T12:00:00Z'), hour = 3600e3
  const row = (...windows) => [{ slug: 'a', windows }]
  assert.equal(usageQuiet([]), false, 'no reading at all: unknown is not clear'); assert.equal(usageQuiet(row({ label: 'Weekly', used_percent: 89 })), true)
  assert.equal(usageQuiet(row({ label: 'Weekly', used_percent: 90 })), false)
  assert.equal(usageQuiet(row({ label: 'Weekly', used_percent: 70 }), 70), false, 'the card\'s own threshold')
  // Half used after one of five hours: the limit comes before the reset.
  const fast = { label: 'Session', used_percent: 50, resets_at: new Date(now + 4 * hour).toISOString() }
  assert.equal(usageQuiet(row(fast), undefined, false, now), false)
  assert.equal(usageQuiet(row(fast), undefined, true, now), false, 'size M prints it for the session window')
  const week = { label: 'Weekly', used_percent: 50, resets_at: new Date(now + 6 * 24 * hour).toISOString() }
  assert.equal(usageQuiet(row(week), undefined, false, now), false)
  assert.equal(usageQuiet(row(week), undefined, true, now), true, 'size M prints no weekly pace line')
  assert.equal(usageQuiet([{ slug: 'a', staleAt: '2027-01-01T00:00:00Z', windows: [fast] }], undefined, false, now), true, 'a dated reading prints no pace line')
})

test('services: gateway stopped, a platform that needs attention, an MCP server that failed or needs sign-in', () => {
  assert.equal(gatewayQuiet({ gateway_running: true, gateway_platforms: { a: { state: 'connected' }, b: { state: 'paused' } } }), true)
  assert.equal(gatewayQuiet({ gateway_running: false }), false)
  for (const more of [{ gateway_state: 'degraded' }, { gateway_state: 'startup_failed' }, { gateway_heartbeat_stale_s: 30 }]) assert.equal(gatewayQuiet({ gateway_running: true, ...more }), false, JSON.stringify(more))
  assert.equal(gatewayQuiet({ gateway_running: true, gateway_platforms: { a: { state: 'fatal' } } }), false)
  assert.equal(mcpQuiet([{ status: 'connected' }, { status: 'lazy' }, { status: 'failed', disabled: true }]), true)
  assert.equal(mcpQuiet([{ status: 'failed' }]), false); assert.equal(mcpQuiet([{ needs_auth: true }]), false)
})

test('machine: over one of the card\'s thresholds', () => {
  const m = { cpu_percent: 10, memory: { percent: 60 }, disk: { percent: 10 } }
  assert.equal(machineQuiet(m, {}), true); assert.equal(machineQuiet(m, { warnMem: 50 }), false)
})

test('workers, memory, inbox, live', () => {
  assert.equal(workersQuiet({ active: [] }), true); assert.equal(workersQuiet({}), true); assert.equal(workersQuiet({ active: [{}] }), false)
  const files = chars => ({ files: { memory: { enabled: true, chars, limit: 100 }, user: { enabled: false, chars: 100, limit: 100 } } })
  assert.equal(memoryQuiet(files(89)), true); assert.equal(memoryQuiet(files(90)), false)
  assert.equal(inboxQuiet({ unread: 0, items: [{ unread: false }] }), true)
  assert.equal(inboxQuiet({ unread: 2, items: [] }), false); assert.equal(inboxQuiet({ unread: 0, items: [{ unread: true }] }), false)
  assert.equal(liveQuiet({ available: true, groups: [], mains: [] }, []), true)
  assert.equal(liveQuiet({ available: true, groups: [], mains: [{ id: 'm', now: { at: 1, tools: ['patch'] } }] }, []), false)
})

test('job result: the last run failed, or there is text to show', () => {
  const ok = { enabled: true, last_status: 'ok' }, out = (more, runs = 1) => ({ runs, latest: { text: '', ...more } })
  assert.equal(jobResultQuiet(ok, { runs: 0, latest: null }, ''), true, 'never ran')
  assert.equal(jobResultQuiet(ok, out(), ''), true, 'a silent run')
  assert.equal(jobResultQuiet(ok, out(), 'text'), false)
  assert.equal(jobResultQuiet(ok, out({ truncated: true }), ''), false, 'the answer is past the read cap')
  for (const more of [{ last_status: 'error' }, { last_status: 'delivery_failed' }, { last_delivery_error: 'x' }]) assert.equal(jobResultQuiet({ ...ok, ...more }, out(), ''), false, JSON.stringify(more))
})

// ---------- the page ----------
const { entryPoints, outfile, ...rest } = options
const code = (await build({ ...rest, write: false, logLevel: 'silent', stdin: { resolveDir: root, contents: `
export { default as plugin } from './src/ui/index.jsx'
export { DashboardPage } from './src/ui/page.jsx'
export { QuickLaunchPage } from './src/ui/settings.jsx'
export { R, $dlg, $sync } from './src/ui/runtime.js'` } })).outputFiles[0].text

const G = globalThis.__q = { host: {}, answers: {}, dirty: false }
const named = spec => [...new Set([...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)].filter(m => m[2] === spec).flatMap(m => m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0])))]
const SDK = {
  host: 'G.host', atom: 'v => { let x = v; const ls = new Set(); return { get: () => x, set: n => { if (n === x) return; x = n; G.dirty = true; ls.forEach(f => f(n)) }, listen: f => (ls.add(f), () => ls.delete(f)) } }',
  useValue: 'a => a.get()', useI18n: '() => ({ locale: "en" })', usePluginI18n: '() => (k, v) => G.t(k, v)', cn: '(...a) => a.filter(Boolean).join(" ")',
  useQuery: 'o => { const a = G.answers[o.queryKey[1]]; return { isSuccess: true, isLoading: false, refetch() {}, dataUpdatedAt: G.at, ...(typeof a === "function" ? a(o.queryKey) : a) } }',
  STATUSBAR_AREAS: "{ left: 'statusBar.left', right: 'statusBar.right' }", usePortalShell: '() => false',
  useQueryClient: '() => ({})', queryClient: '{ invalidateQueries() {}, removeQueries() {} }', pluginSettingsHref: '() => "/settings"',
  ModelMenuCloseContext: '{ Provider: { ctx: { stack: [] } } }'
}
const REACT = `const G = globalThis.__q
export class Component { constructor(p) { this.props = p } }
export const createContext = v => { const c = { stack: [v] }; c.Provider = { ctx: c }; return c }
export const useContext = c => c.stack.at(-1)
export const useState = v => G.useState(v), useRef = v => G.useState({ current: v })[0], useEffect = (f, deps) => G.useEffect(f, deps)
export const useReducer = (f, v) => [v, () => {}], useMemo = f => f(), useCallback = f => f, Children = { toArray: c => [c].flat(9).filter(x => x != null && x !== false) }`
const JSX = 'export const jsx = (type, props, key) => ({ type, props, key }), jsxs = jsx, Fragment = "fragment"'
registerHooks({
  resolve: (spec, ctx, next) => (spec === 'ht-quiet' || ['@hermes/plugin-sdk', 'react', 'react/jsx-runtime'].includes(spec) ? { url: 'ht-q:' + spec, shortCircuit: true } : next(spec, ctx)),
  load: (url, ctx, next) => {
    if (!url.startsWith('ht-q:')) return next(url, ctx)
    const spec = url.slice(5)
    const source = spec === 'ht-quiet' ? code : spec === 'react' ? REACT : spec === 'react/jsx-runtime' ? JSX
      : 'const G = globalThis.__q\n' + [...named(spec), 'STATUSBAR_AREAS', 'usePortalShell'].map(n => `export const ${n} = ${SDK[n] || JSON.stringify(n)}`).join('\n')
    return { format: 'module', shortCircuit: true, source }
  }
})
globalThis.window = {}
globalThis.location = { hash: '#/ultimate-dashboard' }
const body = {}
globalThis.document = { hidden: false, body, activeElement: body, documentElement: { dir: 'ltr', lang: 'en' }, head: { append() {} }, createElement: () => ({ remove() {} }), querySelector: () => null, querySelectorAll: () => [] }
const M = await import('ht-quiet')
G.t = (k, v) => { const w = FLAT.en[k] ?? k; return typeof w === 'function' ? w(v) : w }

// A very small React: one hook list per place in the tree.
const roots = new Map()
function renderer(element) {
  const inst = new Map()
  let current, seen, queue
  const slot = init => { const h = current.hooks, i = current.i++; if (!(i in h)) h[i] = init(); return h[i] }
  const useState = v => { const s = slot(() => { const s = [typeof v === 'function' ? v() : v, n => { const x = typeof n === 'function' ? n(s[0]) : n; if (x !== s[0]) { s[0] = x; G.dirty = true } }]; return s }); return [s[0], s[1]] }
  const useEffect = (f, deps) => { const e = slot(() => ({})); if (!deps || !e.deps || deps.some((d, i) => !Object.is(d, e.deps[i]))) { e.deps = deps; queue.push(() => { e.off?.(); const off = f(); e.off = typeof off === 'function' ? off : null }) } }
  function draw(x, path) {
    if (x == null || typeof x === 'boolean') return []
    if (Array.isArray(x)) return x.flatMap((c, i) => draw(c, `${path}/${c?.key ?? i}`))
    if (typeof x !== 'object') return [String(x)]
    const { type, props } = x
    if (type.ctx) { type.ctx.stack.push(props.value); try { return draw(props.children, path) } finally { type.ctx.stack.pop() } }
    if (type === 'fragment') return draw(props.children, path)
    if (typeof type !== 'function') return [{ tag: type, props, kids: draw(props.children, path + '>') }]
    const id = `${path}<${type.name}${x.key != null ? ':' + x.key : ''}`
    const node = inst.get(id) || inst.set(id, { hooks: [] }).get(id)
    seen.add(id)
    if (type.prototype?.render) {
      const c = new type(props)
      if (node.error) c.state = node.error
      try { return draw(c.render(), id) } catch (e) { c.state = node.error = type.getDerivedStateFromError(e); return draw(c.render(), id) }
    }
    const outer = current
    current = node; node.i = 0
    try { const out = type(props); return draw(out, id) } finally { current = outer }
  }
  const drop = keep => { for (const [id, node] of inst) if (!keep.has(id)) { node.hooks.forEach(h => h?.off?.()); inst.delete(id) } }
  // Draw, run the effects, and draw again while something changed. A card that never settles is a render loop.
  const render = () => {
    for (let round = 0; round < 8; round++) {
      Object.assign(G, { useState, useEffect, dirty: false }); seen = new Set(); queue = []
      const out = draw(element, '')
      drop(seen); queue.forEach(f => f())
      if (!G.dirty) return out
    }
    assert.fail('the page keeps re-rendering')
  }
  return { render, unmount: () => drop(new Set()) }
}

const nodes = list => list.flatMap(n => (typeof n === 'string' ? [] : [n, ...nodes(n.kids)]))
const text = list => list.map(n => (typeof n === 'string' ? n : text(n.kids))).join('')

const timers = []
const flush = () => timers.splice(0).forEach(f => f())
const NOW = { data: [] }
// A fresh view holding `cards` ([type, options, size]); every read answers "nothing to report" unless `answers` says otherwise.
function setup(cards, answers = {}) {
  for (const r of roots.values()) r.unmount()
  roots.clear(); timers.length = 0; document.activeElement = body
  G.at = Date.now() // one reading time per view: a new one on every render never settles when a render takes over a millisecond
  G.answers = { active: NOW, approvals: NOW, cron: NOW, mcp: NOW, sessions: NOW, status: { data: { gateway_running: true } }, models: { data: { providers: [] } }, usage: NOW, ...answers }
  const still = v => ({ get: () => v, listen: () => () => {} }) // the host.state atoms the plugin follows
  Object.assign(G.host, { navigate() {}, notify() {}, openSession: async () => {}, request: async () => ({}), state: { connectionId: still(null), profile: still('default'), gatewayProfile: still('default'), focusedSessionOwner: still(null), focusedStoredSessionId: { get: () => null } } })
  const off = () => {}
  let doc
  M.plugin.register({
    source: 'plugin:ud', i18n: { register: () => off, t: (k, v) => G.t(k, v), onLocaleChange: () => off }, storage: { get: (k, d) => d, set() {} },
    onDispose: off, register: () => off, registerMany: () => off, registerSettingsPage: () => off, addEventListener: () => off, setInterval: () => off,
    setTimeout: f => { timers.push(f); return off }, onEvent: () => off, rest: () => new Promise(() => {})
  })
  M.$sync.set({ backend: 'on', version: null, error: null })
  doc = M.R.store
  doc.addView('Quiet')
  for (const [type, opts = { quiet: true }, size] of cards) assert.ok(doc.addCard(type, size, opts), type)
  timers.length = 0
  return view()
}
function view(side = false) {
  const r = roots.get(side) || roots.set(side, renderer({ type: M.DashboardPage, props: { side } })).get(side)
  const all_ = nodes(r.render())
  const grid = all_.find(n => n.props.className === 'ht-grid')
  const cards = all_.filter(n => n.props['data-card-id'])
  const line = grid && nodes(grid.kids).find(n => n.props.className === 'ht-qt')
  const button = line && nodes(line.kids).find(n => n.tag === 'button')
  return {
    all: all_, cards, drawn: cards.map(c => c.props['data-card-id'].split('~')[0]),
    line: line ? bare(text(line.kids)) : '', button, heading: line ? bare(text(nodes(line.kids).filter(n => n.tag === 'h2'))) : '',
    clear: !!all_.find(n => n.tag === 'h2' && text([n]) === FLAT.en['qt.clear'])
  }
}
const N = n => `Hidden cards with nothing to report: ${n}`
const bare = s => s.replace(/[\u2066-\u2069]/g, '') // the marks around {t}

test('page: a quiet card is hidden, one line says so, and "All clear" heads it', () => {
  const v = setup([['approvals']])
  assert.deepEqual(v.drawn, [])
  assert.equal(v.clear, true); assert.equal(v.line, 'All clear' + N(1) + ' Show' + 'Updated just now')
  assert.equal(v.all.some(n => n.props['aria-live'] && text([n]).includes('All clear')), false, 'plain text, not a live region')
})

test('page: with a card drawn there is the line but no heading; with the option off there is no line', () => {
  let v = setup([['approvals'], ['services', {}]])
  assert.deepEqual(v.drawn, ['services']); assert.equal(v.clear, false); assert.equal(v.line, N(1) + ' Show')
  v = setup([['approvals', {}]])
  assert.deepEqual(v.drawn, ['approvals']); assert.equal(v.line, '')
})

test('page: Show draws the hidden cards until the view changes or the page is left; then it reads Hide', () => {
  let v = setup([['approvals']])
  v.button.props.onClick(); v = view()
  assert.deepEqual(v.drawn, ['approvals']); assert.equal(v.clear, false); assert.equal(v.line, N(1) + ' Hide')
  v.button.props.onClick(); assert.deepEqual(view().drawn, [])
  view().button.props.onClick(); assert.deepEqual(view().drawn, ['approvals'])
  const here = M.R.store.get().activeView, other = M.R.store.get().views[0].id
  M.R.store.setActiveView(other); view(); M.R.store.setActiveView(here)
  assert.deepEqual(view().drawn, [], 'back on the view: hidden again')
  view().button.props.onClick(); view(); roots.get(false).unmount(); roots.delete(false)
  assert.deepEqual(view().drawn, [], 'back on the page: hidden again')
})

test('page: edit mode draws every card, tagged with its rule; no line', () => {
  setup([['approvals'], ['services', {}]])
  M.R.store.beginEdit()
  const v = view()
  assert.deepEqual(v.drawn, ['approvals', 'services']); assert.equal(v.line, '')
  const tags = v.cards.map(c => nodes(c.kids).find(n => n.tag === 'span' && text([n]) === 'Only when needed'))
  assert.equal(tags[0].props.title, FLAT.en['quiet.approvals']); assert.equal(tags[1], undefined)
  M.R.store.cancelEdit()
})

test('page: "Checking cards…" while nothing is drawn and a card still waits', () => {
  let v = setup([['approvals'], ['memory']], { memory: loading })
  assert.deepEqual(v.drawn, []); assert.equal(v.clear, false); assert.equal(v.line, 'Checking cards…' + N(1) + ' Show')
  v = setup([['memory']], { memory: loading })
  assert.equal(v.line, 'Checking cards…')
  v = setup([['memory'], ['services', {}]], { memory: loading })
  assert.equal(v.line, '', 'something is drawn: nothing to say yet')
})

test('page: a view without cards keeps its own text, without "All clear"', () => {
  const v = setup([])
  assert.equal(v.clear, false); assert.equal(v.line, ''); assert.ok(v.all.some(n => n.props.className === 'ht-empty' && text([n]).startsWith(FLAT.en['view.empty'])))
})

test('page: the side panel behaves the same, with its own Show', () => {
  setup([['approvals']])
  view().button.props.onClick()
  assert.deepEqual(view().drawn, ['approvals']); assert.deepEqual(view(true).drawn, [])
  assert.equal(view(true).line, 'All clear' + N(1) + ' Show' + 'Updated just now')
})

test('page: a card that crashes is drawn, so the page does not say "All clear" or keep checking', () => {
  const v = setup([['memory'], ['approvals']], { memory: { data: { available: true } } })
  assert.deepEqual(v.drawn, ['memory']); assert.equal(v.clear, false); assert.equal(v.line, N(1) + ' Show')
})

// ---------- "All clear" must not rest on old data ----------
const aged = (minutes, data = []) => ({ data, dataUpdatedAt: Date.now() - minutes * 60e3 })
// Every card with the option, each in its quiet state: [the card, the query its "Updated" line uses, that query's data, other reads].
const QUIET_DATA = {
  approvals: [['approvals'], 'approvals', []],
  cron: [['cron'], 'cron', []],
  usage: [['usage'], 'usage', [{ slug: 'a', name: 'A', windows: [{ label: 'Weekly', used_percent: 1 }] }], { models: { data: { providers: [{ slug: 'a', authenticated: true }] } } }],
  spare: [['spare'], 'usage', [{ slug: 'a', name: 'A', windows: [{ label: 'Weekly', used_percent: 80 }] }], { models: { data: { providers: [{ slug: 'a', authenticated: true }] } } }],
  services: [['services'], 'status', { gateway_running: true }],
  machine: [['machine'], 'machine', { available: true, cpu_percent: 1, memory: { percent: 1 }, disk: { percent: 1, total: 2, used: 1 } }],
  workers: [['workers'], 'workers', { available: true, workers: [] }, { delegation: { data: { active: [] } } }],
  'job-result': [['job-result', { quiet: true, job: 'j1' }], 'job-output', { available: true, runs: 0, latest: null }, { cron: { data: [{ job_id: 'j1', name: 'J', enabled: true, last_status: 'ok', schedule: 'every 5m' }] } }],
  health: [['health'], 'status', { gateway_running: true }],
  memory: [['memory'], 'memory', { available: true, files: { memory: { enabled: true, chars: 1, limit: 100 }, user: { enabled: false } } }],
  inbox: [['inbox'], 'inbox', { items: [], unread: 0 }],
  live: [['live'], 'live', { available: true, groups: [], mains: [] }]
}
test('page: a reading more than 20 minutes old turns "All clear" into its age, on every card; one late read of plan usage does not', () => {
  assert.deepEqual(Object.keys(QUIET_DATA).sort(), CARDS.filter(c => hasOption(c.id, 'quiet')).map(c => c.id).sort())
  for (const [type, [card, key, data, more]] of Object.entries(QUIET_DATA)) {
    const v = setup([card], { ...more, [key]: aged(25, data) })
    assert.deepEqual(v.drawn, [], type)
    assert.equal(v.heading, 'Last updated 25 min ago', type); assert.doesNotMatch(v.line, /All clear|Updated just/, type)
    const fresh = setup([card], { ...more, [key]: aged(12, data) })
    assert.equal(fresh.heading, 'All clear', type); assert.ok(fresh.line.endsWith('Updated 12 min ago'), `${type}: ${fresh.line}`)
  }
})

test('page: the oldest of the hidden cards counts; with a card drawn there is no age', () => {
  let v = setup([['approvals'], ['cron']], { approvals: aged(1), cron: aged(30) })
  assert.equal(v.heading, 'Last updated 30 min ago')
  v = setup([['approvals'], ['services', {}]], { approvals: aged(30) })
  assert.equal(v.line, N(1) + ' Show')
})

test('page: while a query starts over, the age stays that of the kept answer', () => {
  const busy = (...ids) => ({ data: ids.map(id => ({ id, status: 'working' })) })
  const kept = aged(30) // once: a new time on every render would never settle
  const byKey = key => (key[2] === 's1' ? kept : { ...loading, dataUpdatedAt: 0 })
  setup([['approvals']], { active: busy('s1'), approvals: byKey })
  G.answers.active = busy('s1', 's2')
  assert.equal(view().heading, 'Last updated 30 min ago')
})

test('page: a Usage card with no reading at all is drawn, and the page does not say "All clear"', () => {
  const v = setup([['usage'], ['approvals']], { models: { data: { providers: [{ slug: 'a', authenticated: true }] } }, usage: NOW })
  assert.deepEqual(v.drawn, ['usage']); assert.equal(v.clear, false); assert.equal(v.line, N(1) + ' Show')
})

// ---------- a job that did not run on time ----------
test('cards: Scheduled jobs prints "Overdue" in place of "Next run" at every size, also with the field off', () => {
  const job = more => ({ job_id: 'j1', name: 'J', enabled: true, schedule: 'every 5m', last_status: 'ok', next_run_at: '2026-12-31T06:00:00Z', ...more })
  const show = (size, more, opts = {}) => {
    const v = setup([['cron', opts, size]], { cron: { data: [job(more)] } })
    return { drawn: v.drawn.length, out: bare(text(v.cards)), warn: v.cards.flatMap(c => nodes(c.kids)).filter(n => n.props.className === 'ht-st' && n.props['data-tone'] === 'warn').map(n => bare(text([n]))) }
  }
  for (const size of ['m', 'l', 'xl']) {
    const late = show(size, { overdue: true })
    assert.equal(late.warn.length, 1, size); assert.match(late.warn[0], /^Overdue: \S/, size); assert.doesNotMatch(late.out, /Next run: /, size)
    assert.doesNotMatch(show(size, {}).out, /Overdue/, size)
    assert.equal(show(size, { overdue: true }, { fields: ['schedule'] }).warn.length, 1, `${size}: the field is off`)
    assert.equal(show(size, { overdue: true }, { quiet: true }).drawn, 1, size)
    assert.equal(show(size, {}, { quiet: true }).drawn, 0, size)
  }
  assert.match(show('m', {}).out, /Next run: /)
})

test('cards: an overdue job sorts with the problems', () => {
  const job = (job_id, more) => ({ job_id, name: job_id, enabled: true, schedule: 'every 5m', last_status: 'ok', next_run_at: '2027-06-01T00:00:00Z', ...more })
  const v = setup([['cron', {}, 'l']], { cron: { data: [job('Soon', { next_run_at: '2026-01-01T00:00:00Z' }), job('Late', { overdue: true })] } })
  const names = v.cards.flatMap(c => nodes(c.kids)).filter(n => n.props.className === 'ht-rw-t').map(n => text([n]))
  assert.deepEqual(names, ['Late', 'Soon'])
})

// ---------- a gateway that runs but does not respond ----------
test('cards: Services says so and stays drawn', () => {
  const card = status => setup([['services']], { status: { data: status } })
  for (const status of [{ gateway_running: true, gateway_state: 'degraded' }, { gateway_running: true, gateway_heartbeat_stale_s: 40 }]) {
    const v = card(status)
    assert.deepEqual(v.drawn, ['services']); assert.match(text(v.cards), /GatewayNot responding/)
    assert.ok(v.cards.flatMap(c => nodes(c.kids)).some(n => n.props['data-tone'] === 'warn' && text([n]) === 'Not responding'))
  }
  for (const status of [{ gateway_running: false }, { gateway_running: true, gateway_state: 'startup_failed' }]) {
    const v = card(status)
    assert.match(text(v.cards), /GatewayNot running/)
    assert.ok(v.cards.flatMap(c => nodes(c.kids)).some(n => n.props['data-tone'] === 'bad' && text([n]) === 'Not running'))
  }
})

// ---------- behaviour 2, through the cards ----------
const err = { data: undefined, error: new Error('boom'), isSuccess: false }
const idle = { data: undefined, isPending: true, fetchStatus: 'idle', isSuccess: false }
test('cards: error, stale data, not available, no data while idle and backend off are all drawn', () => {
  const drawn = (type, answers) => setup([[type]], answers).drawn.length === 1
  assert.equal(drawn('approvals', {}), false)
  assert.equal(drawn('approvals', { approvals: err }), true, 'error')
  assert.equal(drawn('approvals', { approvals: { data: [], error: new Error('x') } }), true, 'stale')
  assert.equal(drawn('approvals', { approvals: idle }), true, 'idle')
  assert.equal(drawn('inbox', { inbox: { data: { items: [], unread: 0 } } }), false)
  assert.equal(drawn('inbox', { inbox: { data: { available: false } } }), true, 'not available')
  const mem = { memory: { data: { available: true, files: { memory: { enabled: true, chars: 1, limit: 100 }, user: { enabled: false } } } } }
  assert.equal(drawn('memory', mem), false)
  setup([['memory']], mem); M.$sync.set({ backend: 'off' }); assert.deepEqual(view().drawn, ['memory'], 'backend off')
})

test('cards: a failed MCP read does not count for Services, but does for Health', () => {
  const drawn = (type, answers) => setup([[type]], answers).drawn.length === 1
  assert.equal(drawn('services', {}), false)
  assert.equal(drawn('services', { mcp: err }), false)
  assert.equal(drawn('services', { mcp: { data: [{ name: 's', status: 'failed' }] } }), true)
  assert.equal(drawn('services', { status: err }), true)
  assert.equal(drawn('health', {}), false)
  assert.equal(drawn('health', { mcp: err }), true)
  assert.equal(drawn('health', { cron: err }), true, 'something could not be checked')
  assert.equal(drawn('health', { cron: { data: [], error: new Error('x') } }), true, 'stale half')
  assert.equal(drawn('health', { status: { data: { gateway_running: false } }, cron: loading }), true, 'a known problem does not wait')
  assert.equal(setup([['health']], { cron: loading }).line, 'Checking cards…')
})

test('cards: one that still needs setting up is drawn', () => {
  const drawn = (cards, answers) => setup(cards, answers).drawn.length === 1
  const job = { job_id: 'j1', name: 'J', enabled: true, last_status: 'ok', schedule: 'every 5m' }
  const out = { cron: { data: [job] }, 'job-output': { data: { available: true, runs: 0, latest: null } } }
  assert.equal(drawn([['job-result']]), true, 'no job chosen')
  assert.equal(drawn([['job-result', { quiet: true, job: 'gone' }]], out), true, 'the job is gone')
  assert.equal(drawn([['job-result', { quiet: true, job: 'j1' }]], out), false)
  assert.equal(drawn([['job-result', { quiet: true, job: 'j1' }]], { ...out, 'job-output': err }), true)
  assert.equal(drawn([['cron', { quiet: true, pinnedOnly: true }]], { cron: { data: [job] } }), true, 'only pinned, none pinned')
  assert.equal(drawn([['cron']], { cron: { data: [job] } }), false)
})

test('cards: each of the others has both answers', () => {
  const drawn = (type, answers) => setup([[type]], answers).drawn.length === 1
  const win = p => ({ models: { data: { providers: [{ slug: 'a', authenticated: true }] } }, usage: { data: [{ slug: 'a', name: 'A', windows: [{ label: 'Weekly', used_percent: p }] }] } })
  assert.deepEqual([drawn('usage', win(10)), drawn('usage', win(95))], [false, true])
  const machine = p => ({ machine: { data: { available: true, cpu_percent: p, memory: { percent: 1 }, disk: { percent: 1, total: 2, used: 1 } } } })
  assert.deepEqual([drawn('machine', machine(10)), drawn('machine', machine(99))], [false, true])
  const workers = active => ({ delegation: { data: { active } }, workers: { data: { available: true, workers: [] } } })
  assert.deepEqual([drawn('workers', workers([])), drawn('workers', workers([{ id: 'w' }]))], [false, true])
  const live = mains => ({ live: { data: { available: true, groups: [], mains } } })
  assert.deepEqual([drawn('live', live([])), drawn('live', live([{ id: 'm', now: { at: 1, tools: ['patch'] } }]))], [false, true])
  assert.equal(drawn('live', { ...live([]), active: { data: [{ id: 'a', status: 'working' }] } }), true, 'a running turn with no tool call yet')
  assert.equal(drawn('live', { ...live([]), active: { data: [{ id: 'a', status: 'waiting' }] } }), true, 'a chat waiting for the user that /live does not list')
})

test('cards: Health names a failed MCP or plan usage read and does not say "All good"', () => {
  const card = answers => bare(text(setup([['health']], answers).cards))
  for (const [answers, what] of [[{ mcp: err }, 'MCP servers'], [{ usage: err }, 'Usage'], [{ mcp: err, usage: err }, 'MCP servers, Usage']]) {
    const out = card(answers)
    assert.ok(out.includes("Couldn't check everything") && out.includes("Couldn't check: " + what), out); assert.doesNotMatch(out, /All good/)
  }
  const found = card({ status: { data: { gateway_running: false } }, mcp: err })
  assert.ok(found.includes('Needs attention') && found.includes("Couldn't check: MCP servers"), found)
  // a status or job list read that fails over old data is named too, once
  const old = data => ({ data, error: new Error('boom') })
  const both = card({ status: old({ gateway_running: true }), cron: old([]) })
  assert.ok(both.includes("Couldn't check: Gateway, Scheduled jobs"), both); assert.doesNotMatch(both, /All good|Gateway, Scheduled jobs, /)
})

test('cards: a foot says "Last updated" when any read of the card failed', () => {
  const foot = (card, answers) => words(setup([card], answers))
  const workers = { delegation: { data: { active: [] } }, workers: { data: { available: true, workers: [] } } }
  const live = { active: NOW, live: { data: { available: true, groups: [], mains: [] } } }
  const job = { cron: { data: [{ job_id: 'j1', name: 'J', enabled: true, last_status: 'ok', schedule: 'every 5m' }], isSuccess: true }, 'job-output': { data: { available: true, runs: 0, latest: null } } }
  for (const [type, answers, key] of [['workers', workers, 'delegation'], ['live', live, 'active'], ['job-result', job, 'cron']]) {
    const card = [type, { quiet: false, job: 'j1' }]
    assert.doesNotMatch(foot(card, answers), /Last updated/, key)
    assert.match(foot(card, { ...answers, [key]: { ...answers[key], error: new Error('boom') } }), /Last updated just now/, key)
  }
})

test('cards: a chat waiting for the user says so, not "Thinking"', () => {
  const out = words(setup([['live']], { live: { data: { available: true, groups: [], mains: [] } }, active: { data: [{ id: 'a', status: 'waiting' }] } }))
  assert.ok(out.includes('Waiting for you'), out); assert.doesNotMatch(out, /Thinking/)
})

// ---------- behaviour 3 ----------
test('approvals: when the busy chats change the key, the card keeps its last answer until the new one arrives', () => {
  const busy = (...ids) => ({ data: ids.map(id => ({ id, status: 'working' })) })
  let rows = []
  const byKey = key => (key[2] === 's1' ? { data: rows } : loading)
  let v = setup([['approvals']], { active: busy('s1'), approvals: byKey })
  assert.deepEqual(v.drawn, [])
  G.answers.active = busy('s1', 's2'); v = view()
  assert.deepEqual(v.drawn, []); assert.equal(v.line, 'All clear' + N(1) + ' Show' + 'Updated just now', 'no blink')
  G.answers.approvals = err; assert.deepEqual(view().drawn, ['approvals'])
  rows = [{ kind: 'command', session: { id: 's1' }, request_id: 'r', command: 'ls' }]
  G.answers = { ...G.answers, active: busy('s1'), approvals: byKey }; assert.deepEqual(view().drawn, ['approvals'])
  G.answers.active = busy('s1', 's3'); assert.deepEqual(view().drawn, ['approvals'], 'a drawn card stays drawn while the new list loads')
})

// ---------- behaviour 5 ----------
test('focus: a card that holds keyboard focus stays until focus leaves it', () => {
  const row = { kind: 'command', session: { id: 's1' }, request_id: 'r', command: 'ls' }
  let v = setup([['approvals']], { approvals: { data: [row] } })
  const card = v.cards[0], inside = new Set(), el = { isConnected: true, contains: x => x === el || inside.has(x), focus() { document.activeElement = el; card.props.onFocus({ target: el, currentTarget: el }) } }
  const button = { isConnected: true, disabled: false, matches: () => true }
  inside.add(button); el.matches = () => true
  assert.equal(card.props.tabIndex, -1)
  document.activeElement = button; card.props.onFocus({ target: button, currentTarget: el })
  // Approved: the button is disabled and blurs, then its row goes.
  button.disabled = true; document.activeElement = body
  view().cards[0].props.onBlur({ target: button, currentTarget: el, relatedTarget: null }); flush()
  assert.equal(document.activeElement, el, 'the card takes the focus the button dropped')
  G.answers.approvals = NOW; v = view()
  assert.deepEqual(v.drawn, ['approvals']); assert.equal(v.line, '', 'a held card is not counted as hidden')
  // The user leaves.
  document.activeElement = {}
  v.cards[0].props.onBlur({ target: el, currentTarget: el, relatedTarget: document.activeElement }); flush()
  assert.deepEqual(view().drawn, [])
})

test('focus: focus that drops without a blur (the row is simply removed) comes back to the card', () => {
  const v = setup([['approvals']], { approvals: { data: [{ kind: 'command', session: { id: 's1' }, request_id: 'r', command: 'ls' }] } })
  const el = { focus() { document.activeElement = el } }
  v.cards[0].props.ref.current = el
  v.cards[0].props.onFocus({ target: { matches: () => true } })
  G.answers.approvals = NOW
  assert.deepEqual(view().drawn, ['approvals']); assert.equal(document.activeElement, el)
})

test('focus: a mouse click does not hold the card', () => {
  const v = setup([['approvals']], { approvals: { data: [{ kind: 'command', session: { id: 's1' }, request_id: 'r', command: 'ls' }] } })
  v.cards[0].props.onFocus({ target: { matches: () => false } })
  G.answers.approvals = NOW
  assert.deepEqual(view().drawn, [])
})

// ---------- the option ----------
test('options: "When to show" is in the settings of a card with a quiet state, with its rule', () => {
  const dialog = type => {
    setup([[type, {}]])
    const id = M.R.store.activeView().cards[0].id
    M.$dlg.set({ kind: 'options', id })
    const out = view().all.find(n => n.tag === 'SegmentedControl' && n.props.options.some(o => o.id === 'only'))
    return { out, id }
  }
  const { out, id } = dialog('approvals')
  assert.equal(out.props.value, 'always')
  assert.deepEqual(out.props.options.map(o => o.label), ['Always', 'Only when needed'])
  assert.ok(view().all.some(n => text([n]) === FLAT.en['quiet.approvals']))
  out.props.onChange('only'); assert.deepEqual(M.R.store.activeView().cards.find(c => c.id === id).options, { quiet: true })
  out.props.onChange('always'); assert.deepEqual(M.R.store.activeView().cards.find(c => c.id === id).options, {})
  assert.equal(dialog('logs').out, undefined)
  M.$dlg.set(null)
})

test('strings: every card with the option has its rule in both languages, and the redesigned shell renames two', () => {
  const withOption = CARDS.filter(c => hasOption(c.id, 'quiet')).map(c => c.id)
  assert.equal(withOption.length, 12)
  for (const id of withOption) for (const l of ['en', 'ar']) assert.ok(FLAT[l]['quiet.' + id], `${l} ${id}`)
  for (const k of ['quiet.cron', 'quiet.services']) for (const l of ['en', 'ar']) assert.ok(FLAT_REDESIGN[l][k], `${l} ${k}`)
})

// ---------- Spare quota ----------
const days = n => new Date(Date.now() + n * 864e5).toISOString()
const win = (label, used_percent, reset) => ({ label, used_percent, resets_at: days(reset) })
// Claude has spare quota (30% used, a day left: about 65% unused) and a full session window; Codex has none.
const PLANS = [
  { slug: 'codex', name: 'Codex', windows: [win('Weekly', 80, 1)] },
  { slug: 'anthropic', name: 'Claude', windows: [win('Current session', 95, 0.1), win('Current week', 30, 1)] }
]
const MODELS = { data: { model: 'gpt-x', provider: 'codex', providers: ['codex', 'anthropic', 'openrouter'].map(slug => ({ slug, name: { codex: 'Codex', anthropic: 'Claude', openrouter: 'OpenRouter' }[slug], authenticated: true })) } }
const planned = (rows = PLANS, more = {}) => ({ models: MODELS, usage: { data: rows }, ...more })
const spare = (tasks = [], answers = planned(), opts = { quiet: true }) => {
  setup([['spare', opts]], answers)
  for (const x of tasks) assert.ok(M.R.store.addShortcut({ parked: true, ...x }))
  return view()
}
const inCard = v => v.cards.flatMap(c => nodes(c.kids))
const rowsOf = v => inCard(v).filter(n => n.tag === 'button' && n.props.className.startsWith('ht-row-link'))
const words = v => bare(text(v.cards))

test('spare card: hidden with nothing to spare; drawn with the number, the reset and the tight windows', () => {
  assert.deepEqual(spare([{ prompt: 'p' }], planned([PLANS[0]])).drawn, [])
  const v = spare()
  assert.deepEqual(v.drawn, ['spare'])
  const plans = inCard(v).filter(n => n.props.className === 'ht-us')
  assert.equal(plans.length, 1, 'only the plan with spare quota')
  assert.match(bare(text([plans[0]])), /^ClaudeAt this pace, about 65% will go unusedCurrent week · 30% used · resets [^%]+Current session · 95% used · resets /)
  assert.ok(words(v).includes('No tasks yet. Add one here.'))
})

test('spare card: the plan with the most left comes first', () => {
  const v = spare([], planned([{ slug: 'a', name: 'Less', windows: [win('Weekly', 50, 1)] }, { slug: 'b', name: 'More', windows: [win('Weekly', 10, 1)] }]))
  assert.deepEqual(inCard(v).filter(n => n.props.className === 'ht-us-h').map(n => text([n])), ['More', 'Less'])
})

test('spare card: \"Always\" says why there is nothing; the tasks work while plan usage loads or fails', () => {
  const always = { quiet: false } // given to addCard, it wins over the card's start
  assert.ok(words(spare([], planned([PLANS[0]]), always)).includes(FLAT.en['sq.none']))
  assert.ok(words(spare([], planned([]), always)).includes(FLAT.en['u.none']))
  for (const usage of [loading, { data: undefined, error: new Error('boom') }]) {
    const v = spare([{ prompt: 'audit the repo' }], planned(PLANS, { usage }), always)
    assert.equal(rowsOf(v).length, 1); assert.ok(inCard(v).some(n => n.tag === 'form'))
    assert.doesNotMatch(words(v), /not on the plan above/)
  }
})

test('spare card: a row names its own model; the note appears only when the task opens on a plan with nothing to spare', () => {
  const note = (x, answers) => { const [b] = rowsOf(spare([x], answers)); return /Opens on (.+?), not on the plan above/.exec(bare(text([b])))?.[1] ?? null }
  assert.equal(note({ prompt: 'p' }), 'Codex', 'the profile default')
  assert.equal(note({ prompt: 'p', provider: 'anthropic', model: 'claude-x' }), null)
  assert.equal(note({ prompt: 'p', provider: 'openrouter', model: 'or/x' }), 'OpenRouter', 'a provider without a plan row')
  assert.equal(note({ prompt: 'p', model: 'm' }), null, 'provider not known')
  spare([]); M.R.store.setPref('defaultModel', { provider: 'anthropic', model: 'claude-y' }); M.R.store.addShortcut({ parked: true, prompt: 'p' })
  assert.doesNotMatch(words(view()), /not on the plan above/, 'the plugin\'s default model')
  const [b] = rowsOf(spare([{ label: 'Audit', skill: 'review', prompt: 'all of it', provider: 'openrouter', model: 'or/x' }]))
  assert.equal(b.props.title, '/review all of it')
  assert.equal(bare(b.props['aria-label']), 'Open as a draft: Audit. Opens on OpenRouter, not on the plan above')
  assert.ok(nodes(b.kids).some(n => n.tag === 'bdi' && n.props.title === 'or/x'), 'its own model')
})

// The config can name a provider by an alias, or a custom one without its prefix.
const namedDefault = (provider, current) => planned(PLANS, { models: { data: { model: 'm-1', provider, providers: [...MODELS.data.providers, { slug: 'custom:foo', name: 'Foo', authenticated: true, is_current: current }] } } })

test('spare card: an alias that is not on the list of model.options gets no note, but the row shows the model', () => {
  const model = v => nodes(rowsOf(v)[0].kids).find(n => n.tag === 'bdi' && n.props.title)?.props.title ?? null
  assert.equal(model(spare([{ prompt: 'p' }])), null, 'a listed default is not printed')
  const v = spare([{ prompt: 'p' }], namedDefault('claude', false))
  assert.doesNotMatch(words(v), /not on the plan above/); assert.equal(model(v), 'm-1')
  assert.equal(rowsOf(v)[0].props['aria-disabled'], undefined, 'it still opens')
})

// A host that records what a launch asks of Hermes.
function hermes() {
  const calls = { asked: [], drafts: [], opened: [], sent: 0, toasts: [] }, drafts = {}
  Object.assign(G.host, {
    request: async (method, params) => { calls.asked.push([method, params]); return { session_id: 'new-1' } },
    openSession: async id => { calls.opened.push(id) }, notify: m => calls.toasts.push(m),
    composer: { setDraft: async (id, t) => { calls.drafts.push([id, t]); drafts[id] = t; return true }, getDraft: async id => drafts[id], focus() {}, submit: () => { calls.sent++ } }
  })
  return calls
}
const settle = async p => { let done = false; p.then(() => { done = true }); while (!done) { await new Promise(r => setImmediate(r)); flush() } return p }

test('spare card: a click types the text in a new chat made with the model the row implies, and sends nothing', async () => {
  for (const [x, want] of [[{ prompt: 'audit' }, { model: 'gpt-x', provider: 'codex' }], [{ skill: 'review', prompt: 'all', provider: 'anthropic', model: 'claude-x' }, { model: 'claude-x', provider: 'anthropic' }]]) {
    const v = spare([x]), calls = hermes()
    await settle(rowsOf(v)[0].props.onClick())
    assert.deepEqual(calls.asked, [['session.create', want]])
    assert.deepEqual(calls.opened, ['new-1'])
    assert.deepEqual(calls.drafts, [['new-1', x.skill ? '/review all' : 'audit']])
    assert.equal(calls.sent, 0)
    assert.equal(M.R.store.get().shortcuts.filter(s => s.parked).length, 1, 'the task stays')
  }
})

// A plain new chat takes the model last picked in the composer, which may be a paid one on another provider.
test('spare card: when the chat cannot be made or typed into, no plain chat takes its place', async () => {
  for (const broken of ['create', 'composer']) {
    const v = spare([{ prompt: 'audit' }]), calls = hermes()
    let plain = 0
    G.host.newChat = () => { plain++ }
    if (broken === 'create') G.host.request = async () => { throw new Error('no') }
    else G.host.composer.setDraft = async id => { calls.drafts.push([id]); return false }
    const r = await settle(rowsOf(v)[0].props.onClick())
    assert.deepEqual([r.ok, plain, calls.sent], [false, 0, 0], broken)
    assert.deepEqual([...new Set(calls.drafts.map(d => d[0]))], broken === 'create' ? [] : ['new-1'], broken)
    assert.equal(bare(calls.toasts.at(-1).message), `Could not type the task into a chat on ${modelLabel('gpt-x')}. No other chat was opened.`, broken)
  }
})

test('spare card: a custom default provider is named by its current row, in the note and in session.create', async () => {
  const v = spare([{ prompt: 'p' }], namedDefault('foo', true)), calls = hermes()
  assert.match(words(v), /Opens on Foo, not on the plan above/)
  await settle(rowsOf(v)[0].props.onClick())
  assert.deepEqual(calls.asked, [['session.create', { model: 'm-1', provider: 'custom:foo' }]])
})

// An input turns a pasted prompt into one line.
test('spare card: a task of two lines keeps them in the store and in the draft', async () => {
  spare()
  const field = () => inCard(view()).find(n => n.tag === 'Textarea')
  assert.deepEqual([field()?.props.rows, field()?.props.className], [2, 'ht-textarea ht-ql-in'])
  field().props.onChange({ target: { value: 'read the repo\nthen report' } }); view()
  inCard(view()).find(n => n.tag === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(M.R.store.get().shortcuts.at(-1).prompt, 'read the repo\nthen report')
  const calls = hermes()
  await settle(rowsOf(view())[0].props.onClick())
  assert.deepEqual(calls.drafts, [['new-1', 'read the repo\nthen report']])
})

test('spare card: eight tasks show, the rest open in place', () => {
  const v = spare(Array.from({ length: 9 }, (_, i) => ({ prompt: `t${i}` })))
  assert.equal(rowsOf(v).length, 8)
  const more = inCard(v).find(n => n.tag === 'button' && bare(text([n])) === '+1 more')
  assert.ok(more)
  more.props.onClick()
  assert.equal(rowsOf(view()).length, 9)
})

test('spare card: with no model known a row does not open anything, and says so', () => {
  const v = spare([{ prompt: 'p' }], planned(PLANS, { models: { data: { providers: MODELS.data.providers } } })), calls = hermes()
  const [b] = rowsOf(v)
  assert.equal(b.props['aria-disabled'], true); assert.match(text([b]), /model is not known yet/)
  b.props.onClick(); assert.deepEqual([calls.asked, calls.drafts], [[], []])
})

test('spare card: add a task, delete it, undo', () => {
  let v = spare([{ prompt: 'first' }]), calls = hermes()
  const field = () => inCard(view()).find(n => n.tag === 'Textarea'), submit = () => inCard(view()).find(n => n.tag === 'form').props.onSubmit({ preventDefault() {} })
  submit(); assert.equal(M.R.store.get().shortcuts.length, 1, 'nothing typed, nothing added')
  field().props.onChange({ target: { value: '  second  ' } }); view(); submit()
  assert.deepEqual(M.R.store.get().shortcuts.map(s => [s.prompt, s.parked]), [['first', true], ['second', true]])
  assert.equal(field().props.value, '')
  const del = inCard(view()).find(n => n.tag === 'Button' && n.props['aria-label'] === 'Delete: first')
  del.props.onClick()
  assert.deepEqual(rowsOf(view()).map(b => b.props.title), ['second'])
  assert.equal(bare(calls.toasts[0].message), 'Deleted \"first\".'); assert.equal(calls.toasts[0].action.label, 'Undo')
  calls.toasts[0].action.onClick()
  assert.deepEqual(rowsOf(view()).map(b => b.props.title), ['first', 'second'], 'back in its place')
})

test('Quick launch: the strip and its count leave big tasks out', () => {
  setup([])
  for (let i = 0; i < 4; i++) M.R.store.addShortcut({ prompt: `s${i}` })
  M.R.store.addShortcut({ prompt: 'big', parked: true })
  const strip = view().all.find(n => n.props.className === 'ht-ql-list')
  assert.equal(strip.props['data-mode'], 'row', 'five stored, four on the strip')
  assert.equal(nodes(strip.kids).filter(n => n.props.className === 'ht-ql-b').length, 4)
  assert.doesNotMatch(text([strip]), /big/)
})

test('settings: big tasks have their own list, Move works within each, and the dialog has no target or key', () => {
  setup([])
  M.R.store.resetAll()
  for (const [prompt, parked] of [['s1'], ['b1', true], ['s2'], ['b2', true]]) M.R.store.addShortcut({ prompt, parked })
  const page = renderer({ type: M.QuickLaunchPage, props: {} }), draw = () => nodes(page.render())
  const list = name => draw().find(n => n.tag === 'ol' && n.props['aria-label'] === name)
  const names = name => nodes(list(name).kids).filter(n => n.props.className === 'ht-sc-l').map(n => text([n]))
  const press = (name, label) => nodes(list(name).kids).find(n => n.tag === 'Button' && n.props['aria-label'] === label).props.onClick()
  const BIG = FLAT.en['s.big'], SHORT = FLAT.en['s.shortcuts']
  assert.deepEqual([names(SHORT), names(BIG)], [['s1', 's2'], ['b1', 'b2']])
  press(BIG, 'Move up: b2'); assert.deepEqual([names(SHORT), names(BIG)], [['s1', 's2'], ['b2', 'b1']])
  press(SHORT, 'Move down: s1'); assert.deepEqual([names(SHORT), names(BIG)], [['s2', 's1'], ['b2', 'b1']])
  press(BIG, 'Move down: b2'); assert.deepEqual(names(BIG), ['b1', 'b2'])
  const dialog = () => draw().filter(n => n.tag === 'Dialog').flatMap(n => nodes([n]))
  const add = label => draw().find(n => n.tag === 'Button' && text([n]) === label).props.onClick()
  const open = () => ({ title: text(dialog().filter(n => n.tag === 'DialogTitle')), target: dialog().some(n => n.tag === 'SegmentedControl'), key: dialog().some(n => n.tag === 'kbd') })
  add('Add task'); assert.deepEqual(open(), { title: 'Add task', target: false, key: false })
  dialog().find(n => n.tag === 'Textarea').props.onChange({ target: { value: 'b3' } })
  dialog().find(n => n.tag === 'form').props.onSubmit({ preventDefault() {} })
  assert.deepEqual(names(BIG), ['b1', 'b2', 'b3']); assert.equal(M.R.store.get().shortcuts.at(-1).parked, true)
  press(BIG, 'Edit: b3'); assert.equal(open().title, 'Edit task')
  dialog().find(n => n.tag === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(M.R.store.get().shortcuts.at(-1).parked, true)
  add('Add shortcut'); assert.deepEqual(open(), { title: 'Add shortcut', target: true, key: true })
  page.unmount()
})
