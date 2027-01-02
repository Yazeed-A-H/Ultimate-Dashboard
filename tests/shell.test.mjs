// The status-bar chip and the side panel, rendered from src/ with stubs for React and the Hermes SDK (built in memory, no files,
// no dependency). Hooks return their first value and effects run only through mount(), so this shows what is drawn and which reads are asked
// for; layout, focus and Hermes itself need a real window.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { build } from 'esbuild'
import { options, root } from '../tools/build-options.mjs'
import { FLAT, FLAT_REDESIGN } from '../src/ui/i18n.js'

const { entryPoints, outfile, ...rest } = options
const code = (await build({ ...rest, write: false, logLevel: 'silent', stdin: { resolveDir: root, contents: `
export { default as plugin } from './src/ui/index.jsx'
export { StatusChip } from './src/ui/status.jsx'
export { General } from './src/ui/settings.jsx'
export { DashboardPage } from './src/ui/page.jsx'
export { R, $doc, $editing, $dlg } from './src/ui/runtime.js'
export { createStore } from './src/state/store.js'` } })).outputFiles[0].text
const built = (await build({ ...options, write: false, logLevel: 'silent' })).outputFiles[0].text // what ships; static.test.mjs compares it with the committed file

const G = globalThis.__s = { host: {}, queries: [], answers: {}, invalidated: [], locale: 'en', shell: null }
const named = spec => [...new Set([...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)].filter(m => m[2] === spec).flatMap(m => m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0])))]
const SDK = {
  host: 'G.host', atom: 'v => { let x = v; const ls = new Set(); return { get: () => x, set: n => { x = n; ls.forEach(f => f(n)) }, listen: f => (ls.add(f), () => ls.delete(f)) } }',
  useValue: 'a => a.get()', useI18n: '() => ({ locale: G.locale })', usePluginI18n: '() => (k, v) => G.t(k, v)', cn: '(...a) => a.filter(Boolean).join(" ")',
  useQuery: 'o => { G.queries.push(o); return { isSuccess: true, isLoading: false, refetch() {}, dataUpdatedAt: Date.now(), ...G.answers[o.queryKey[1]] } }',
  STATUSBAR_AREAS: "{ left: 'statusBar.left', right: 'statusBar.right' }", usePortalShell: "() => G.shell === 'portal'",
  useQueryClient: '() => ({})', queryClient: '{ invalidateQueries: q => G.invalidated.push([q.queryKey[1], q.refetchType]), removeQueries() {} }', pluginSettingsHref: '(id, p) => `/settings?plugin=${id}&ppage=${p || ""}`'
}
const REACT = `const G = globalThis.__s
export class Component { constructor(p) { this.props = p } }
export const createContext = v => { const c = { stack: [v] }; c.Provider = { ctx: c }; return c }
export const useContext = c => c.stack.at(-1)
export const useState = v => [typeof v === 'function' ? v() : v, () => {}], useReducer = (f, v) => [v, () => {}], useRef = v => ({ current: v })
export const useMemo = f => f(), useCallback = f => f, useEffect = f => { G.effects?.push(f) }, Children = { toArray: c => [c].flat(9).filter(x => x != null && x !== false) }`
const JSX = 'export const jsx = (type, props) => ({ type, props }), jsxs = jsx, Fragment = "fragment"'
registerHooks({
  resolve: (spec, ctx, next) => (/^ht-(src|built)/.test(spec) ? { url: 'ht-s:' + spec, shortCircuit: true }
    : ['@hermes/plugin-sdk', 'react', 'react/jsx-runtime'].includes(spec) ? { url: `ht-s:${spec}${ctx.parentURL.endsWith('?old') ? '?old' : ''}`, shortCircuit: true } : next(spec, ctx)), // ?old on the importer = a host whose SDK has no usePortalShell
  load: (url, ctx, next) => {
    if (!url.startsWith('ht-s:')) return next(url, ctx)
    const [spec, old] = url.slice(5).split('?')
    const source = spec === 'ht-src' ? code : spec === 'ht-built' ? built : spec === 'react' ? REACT : spec === 'react/jsx-runtime' ? JSX
      : 'const G = globalThis.__s\n' + [...named(spec), 'STATUSBAR_AREAS', ...(old ? [] : ['usePortalShell'])].map(n => `export const ${n} = ${SDK[n] || JSON.stringify(n)}`).join('\n')
    return { format: 'module', shortCircuit: true, source }
  }
})
globalThis.window = {}
globalThis.location = { hash: '#/ultimate-dashboard' }
globalThis.document = { hidden: false, documentElement: { dir: 'ltr', lang: 'en' }, head: { append() {} }, createElement: () => ({ remove() {} }), querySelector: () => null, querySelectorAll: () => [] }
const M = await import('ht-src')

const setShell = s => { G.shell = s } // Hermes then draws every mounted component that reads the hook again: here the test does
G.t = (k, v) => { const l = FLAT[G.locale], w = (G.shell ? FLAT_REDESIGN[G.locale][k] : null) ?? l[k] ?? k; return typeof w === 'function' ? w(v) : w }

// Element tree -> plain nodes { tag, props, kids }.
function draw(x) {
  if (x == null || typeof x === 'boolean') return []
  if (Array.isArray(x)) return x.flatMap(draw)
  if (typeof x !== 'object') return [String(x)]
  const { type, props } = x
  if (type.ctx) { type.ctx.stack.push(props.value); try { return draw(props.children) } finally { type.ctx.stack.pop() } }
  if (type === 'fragment') return draw(props.children)
  if (typeof type === 'function') return draw(type.prototype?.render ? new type(props).render() : type(props))
  return [{ tag: type, props, kids: draw(props.children) }]
}
const all = nodes => nodes.flatMap(n => (typeof n === 'string' ? [] : [n, ...all(n.kids)]))
const text = nodes => nodes.map(n => (typeof n === 'string' ? n : text(n.kids))).join('')
const bare = s => s.replace(/[\u2066-\u2069]/g, '')

const still = v => ({ get: () => v, listen: () => () => {} }) // the host.state atoms the plugin follows
function setup(prefs = {}, plugin = M.plugin) {
  const calls = { nav: [], open: [], work: [], closed: 0, labels: 0, locale: [] }, on = {}, live = new Set(), disposers = []
  G.queries.length = 0; G.answers = {}; G.invalidated.length = 0; G.locale = 'en'; location.hash = '#/ultimate-dashboard'; setShell(null)
  const reg = (...i) => { i.forEach(x => live.add(x)); return () => i.forEach(x => live.delete(x)) }, off = () => {}
  Object.assign(G.host, {
    navigate: p => calls.nav.push(p), openSession: async id => { calls.open.push(id) }, notify() {}, request: async () => ({}), i18n: undefined,
    state: { connectionId: still(null), profile: still('default'), gatewayProfile: still('default'), focusedSessionOwner: still(null), focusedStoredSessionId: { get: () => 'chat-1' } },
    openWorkspace: (id, o) => { calls.work.push([id, o]); return () => { calls.closed++; o.onClose?.() } }
  })
  const store = M.createStore(); for (const [k, v] of Object.entries(prefs)) store.setPref(k, v)
  const ctx = {
    source: 'plugin:ud', i18n: { register: () => off, t: (k, v) => G.t(k, v), onLocaleChange: f => (calls.locale.push(f), off) }, storage: { get: (k, d) => (k === 'doc' ? { rev: 0, doc: store.persistable() } : d), set() {} },
    onDispose: f => disposers.push(f), register: reg0 => reg(reg0), registerMany: a => reg(...a), registerSettingsPage: p => (calls.labels++, reg(p)), addEventListener: () => off, setTimeout: () => off, setInterval: () => off,
    onEvent: (type, f) => { on[type] = f; return off }, rest: async () => { throw new Error('404: no backend') }
  }
  M.R.mounts = 0
  plugin.register(ctx)
  return { calls, on, live, dispose: () => disposers.forEach(f => f()), byId: id => [...live].find(i => i.id === id) }
}
// Draw it and run its effects, as Hermes does when it comes on screen or a hook it reads answers anew.
const mount = drawn => { G.effects = []; const out = drawn(), run = G.effects; G.effects = null; run.forEach(f => f()); return out }

// ---------- status-bar chip ----------
const OK = { status: { data: { gateway_running: true } }, cron: { data: [] }, active: { data: [] }, approvals: { data: [] } }
const chip = answers => { G.queries.length = 0; G.answers = { ...OK, ...answers }; const [b] = draw(M.StatusChip()); return { b, tone: b.props['data-tone'], label: bare(b.props['aria-label']), text: bare(text([b])) } }

test('chip: the health light and the number waiting, in words too; it opens the dashboard', () => {
  const f = setup()
  let c = chip()
  assert.deepEqual([c.b.tag, c.b.props.type, c.tone, c.label, c.text], ['button', 'button', 'ok', 'Dashboard · Health: All good', 'Dashboard'])
  c = chip({ cron: { data: [{ name: 'Nightly secret name', enabled: true, last_status: 'error', schedule: 'every 5m' }] }, approvals: { data: [{ session: { id: 's1' }, request_id: 'r1', command: 'rm -rf secret', kind: 'command' }] }, active: { data: [{ id: 's1', status: 'waiting' }, { id: 's2', status: 'waiting' }] } })
  assert.deepEqual([c.tone, c.label, c.text], ['bad', 'Dashboard · Health: Needs attention · Waiting for you: 2', 'Dashboard2'], 'a command and an open question')
  assert.doesNotMatch(JSON.stringify(c.b), /secret/, 'states and counts only')
  c.b.props.onClick(); assert.deepEqual(f.calls.nav, ['/ultimate-dashboard'])
  G.locale = 'ar'; assert.equal(chip().label, 'لوحة التحكم · الحالة العامة: كل شيء سليم')
})

test('chip: never green without fresh answers', () => {
  setup()
  assert.deepEqual([chip({ status: { data: undefined, isLoading: true } }).tone, chip({ status: { data: undefined, isLoading: true } }).label], [undefined, 'Dashboard · Health: Loading…'])
  assert.deepEqual([chip({ status: { data: undefined, error: new Error('x') } }).tone, chip({ approvals: { data: undefined, error: new Error('x') } }).tone], [undefined, undefined])
  const old = chip({ status: { ...OK.status, dataUpdatedAt: Date.now() - 20 * 60e3 } })
  assert.equal(old.tone, undefined); assert.match(old.label, /Health: Last updated 20 min ago$/)
})

test('chip: four light reads on the user\'s refresh, none in a hidden window, no usage or MCP run', () => {
  const reads = refresh => { setup({ refresh }); chip({ active: { data: [{ id: 's1', status: 'working' }] } }); for (const q of G.queries) assert.equal(q.refetchIntervalInBackground, undefined, q.queryKey[1]); return Object.fromEntries(G.queries.map(q => [q.queryKey[1], q.refetchInterval])) }
  assert.deepEqual(reads('1m'), { status: 60e3, cron: 60e3, active: 60e3, approvals: 60e3 })
  assert.deepEqual(reads('15s'), { status: 15e3, cron: 60e3, active: 15e3, approvals: 60e3 })
  assert.deepEqual(reads('manual'), { status: false, cron: false, active: 60e3, approvals: 60e3 }, 'approvals are always checked, as the setting says')
})

test('chip: on by default, follows its setting at once, gone where the host has no status bar', () => {
  let f = setup()
  assert.equal(f.byId('status').area, 'statusBar.right')
  M.R.store.setPref('statusChip', false); assert.equal(f.byId('status'), undefined)
  M.R.store.setPref('statusChip', true); assert.ok(f.byId('status'))
  f.dispose(); assert.equal(f.byId('status'), undefined)
  f = setup({ statusChip: false }); assert.equal(f.byId('status'), undefined)
  assert.equal(M.R.store.setPref('statusChip', 'yes'), false)
})

// ---------- side panel ----------
const el = (type, props) => ({ type, props: props || {} })
const page = props => all(draw(el(M.DashboardPage, props)))
const beside = nodes => nodes.find(n => n.props['aria-label'] === FLAT[G.locale]['act.beside'])

const press = () => beside(page()).props.onClick()
const palette = f => [...f.live].filter(i => i.area === 'PALETTE_AREA').map(i => i.data.label)

test('panel: the header button is there only in the redesigned shell of a host with openWorkspace, and follows a switch; the palette only opens the page', () => {
  const f = setup(), row = ['Ultimate Dashboard: Dashboard']
  assert.equal(beside(page()), undefined, 'classic'); assert.deepEqual(palette(f), row)
  setShell('portal'); assert.ok(beside(mount(page)), 'shown after a switch'); assert.deepEqual(palette(f), row)
  setShell(null); assert.equal(beside(mount(page)), undefined, 'gone again after a switch back'); assert.deepEqual(palette(f), row)
  G.host.openWorkspace = undefined; setShell('portal'); assert.equal(beside(page()), undefined, 'no openWorkspace')
})

test('the built bundle on a host without usePortalShell: it loads, draws the page and offers no panel, also where openWorkspace exists', async () => {
  for (const [host, want] of [['', true], ['?old', false]]) {
    const { default: plugin } = await import('ht-built' + host), f = setup({}, plugin)
    setShell('portal')
    const nodes = mount(() => all(draw(f.byId('page').render())))
    assert.ok(nodes.some(n => 'data-ht-root' in n.props) && nodes.filter(n => n.props['data-card-id']).length > 2, 'the page is drawn')
    assert.equal(!!beside(nodes), want, host || 'a host with the hook'); assert.deepEqual(palette(f), ['Ultimate Dashboard: Dashboard'])
  }
})

test('titles held by Hermes follow a shell switch from our page, the side panel or a settings page; nothing is registered again without a change', () => {
  const f = setup(), titles = () => { const p = [...f.live].filter(i => i.children); assert.equal(p.length, 1, 'one settings entry'); return p[0].children.map(c => c.title) }
  const CLASSIC = ['Quick launch', 'Pinned scheduled jobs', 'Layouts'], NEW = ['Quick launch', 'Pinned routines', 'Layouts']
  const renders = () => { const p = f.byId('settings'); return [p, ...p.children].map(x => x.render) }, first = renders()
  assert.deepEqual(titles(), CLASSIC); mount(page); assert.equal(f.calls.labels, 1, 'opening a page changes nothing')
  let n = 1
  for (const show of [page, () => page({ side: true }), () => all(draw(f.byId('settings').render())), () => all(draw(f.byId('settings').children[1].render()))]) {
    for (const [shell, want] of [['portal', NEW], [null, CLASSIC]]) {
      setShell(shell); mount(show); assert.deepEqual(titles(), want); assert.equal(f.calls.labels, ++n)
      mount(show); M.R.relabel(); M.R.store.setPref('name', `n${n}`); assert.equal(f.calls.labels, n, 'same titles: registered once')
    }
  }
  renders().forEach((r, i) => assert.equal(r, first[i], 'the same render functions: Hermes keeps an open settings page mounted'))
  const moved = () => f.calls.locale.forEach(g => g())
  moved(); assert.equal(f.calls.labels, n); G.locale = 'ar'; moved(); assert.deepEqual([f.calls.labels, titles()[1]], [n + 1, FLAT.ar['s.pinned']], 'a locale change still does')
  M.R.store.setPref('navLabel', 'Home'); assert.deepEqual(palette(f), ['Ultimate Dashboard: Home'])
  f.dispose()
  assert.equal(M.R.relabel, null); for (const id of ['nav', 'open', 'settings', 'status']) assert.equal(f.byId(id), undefined, id)
  n = f.calls.labels; setShell('portal'); mount(page); assert.equal(f.calls.labels, n, 'a page still on screen registers nothing after dispose')
})

test('panel: opens as a tool panel and brings the chat back when another page covers it', () => {
  const f = setup(); setShell('portal')
  const open = hash => { location.hash = hash; f.calls.open.length = f.calls.nav.length = 0; press(); return [f.calls.open[0], f.calls.nav[0]] }
  assert.deepEqual(open('#/ultimate-dashboard'), ['chat-1', undefined])
  assert.deepEqual(open('#/settings?tab=plugins'), ['chat-1', undefined])
  assert.deepEqual(open('#/chat-1'), [undefined, undefined], 'the chat is on screen: nothing moves')
  G.host.state.focusedStoredSessionId.get = () => null
  assert.deepEqual(open('#/ultimate-dashboard'), [undefined, '/']); assert.deepEqual(open('#/'), [undefined, undefined]); assert.deepEqual(open(''), [undefined, undefined])
  const [id, o] = f.calls.work.at(-1)
  assert.deepEqual([id, o.surface, o.title], ['ultimate-dashboard', 'tool-panel', 'Dashboard'])
  assert.ok(all(draw(o.render())).some(n => 'data-ht-panel' in n.props))
  // The header button saves an open edit first, like the Settings button does.
  location.hash = '#/ultimate-dashboard'; M.R.store.beginEdit(); press(); assert.equal(M.R.store.isEditing(), false)
  f.dispose(); assert.equal(f.calls.closed, 1, 'disabling the plugin closes the panel')
  const g = setup(); setShell('portal'); press(); g.calls.work.at(-1)[1].onClose(); g.dispose()
  assert.equal(g.calls.closed, 0, 'a panel the user closed is not closed twice')
})

test('panel: shows the same cards, without editing, dialogs or an id that the page also uses', () => {
  setup(); setShell('portal')
  M.R.store.beginEdit(); M.$dlg.set({ kind: 'gallery' }) // the page left in edit mode
  const full = page(), side = page({ side: true })
  const cards = ns => ns.filter(n => n.props['data-card-id']).map(n => n.props['data-card-id'])
  assert.deepEqual(cards(side), cards(full)); assert.ok(cards(side).length > 2)
  const has = (ns, f) => ns.some(f), grip = n => 'data-grip' in n.props, dialog = n => n.tag === 'Dialog', bar = n => n.props.className === 'ht-editbar', edit = n => 'data-edit-btn' in n.props
  for (const what of [grip, dialog, bar, edit]) { assert.equal(has(full, what), true); assert.equal(has(side, what), false) }
  for (const k of ['data-ht-vm', 'data-ht-cm', 'data-ht-root']) assert.equal(has(side, n => k in n.props), false, k)
  for (const k of ['act.cards', 'views.add', 'act.beside']) assert.equal(has(side, n => n.props['aria-label'] === FLAT.en[k] || (n.tag === 'Button' && text([n]) === FLAT.en[k])), false, k)
  const ids = ns => ns.map(n => n.props.id).filter(Boolean), own = new Set(ids(side))
  assert.ok(own.size > 4); assert.deepEqual(ids(full).filter(i => own.has(i)), [])
  for (const n of side) for (const k of ['aria-labelledby', 'aria-controls']) if (n.props[k]) assert.ok(own.has(n.props[k]), `${k}=${n.props[k]} points inside the panel`)
  M.R.store.cancelEdit()
})

test('panel: a Job result card without a job offers "Choose" on the page only; in the panel no dialog would open', () => {
  setup(); setShell('portal'); assert.ok(M.R.store.addCard('job-result'))
  const choose = ns => ns.some(n => n.tag === 'Button' && text([n]) === FLAT_REDESIGN.en['jr.choose'])
  assert.equal(choose(page()), true); assert.equal(choose(page({ side: true })), false)
})

test('panel: opening it keeps the view on screen; only the page goes to the start view', () => {
  setup(); setShell('portal')
  const [first, second] = M.R.store.get().views.map(v => v.id)
  assert.ok(second, 'the default layout has two views'); M.R.store.setPref('startView', first)
  const open = props => { M.R.store.setActiveView(second); mount(() => page(props)); return M.R.store.get().activeView }
  assert.equal(open({ side: true }), second); assert.equal(open(), first)
})

test('sessions.changed (every ~2 s while a turn runs) makes the chip poll no faster: a fetch only while a page is on screen', () => {
  const f = setup()
  f.on['sessions.changed']({}); assert.deepEqual(G.invalidated.at(-1), ['active', 'none'])
  M.R.mounts = 1
  f.on['sessions.changed']({}); assert.deepEqual(G.invalidated.at(-1), ['active', 'active'])
})

// ---------- usage foot ----------
// model.options sends no reading time for a live window, and Hermes may have read it up to 15 minutes before (SNAPSHOT_STALE_AFTER_S): "Updated just now" would be a claim nobody can make.
test('usage: numbers out of Hermes\' own cache are "checked", never "updated"; a `hermes usage` answer stays "updated"', () => {
  setup()
  const row = more => ({ slug: 'a', name: 'A', windows: [{ label: 'Session', used_percent: 5 }], ...more })
  const foot = (rows, q = {}) => { G.answers = { models: { data: { providers: [] } }, usage: { data: rows, ...q } }; const c = page().find(n => n.props['data-card-id'] === 'usage'); return bare(text(all([c]).filter(n => n.props.className === 'ht-card-f'))) }
  assert.equal(foot([row()]), 'Updated just now')
  assert.equal(foot([row({ staleAt: new Date().toISOString() })]), 'Updated just now', 'that row carries its own date')
  for (const rows of [[row({ cached: true })], [row(), row({ slug: 'b', cached: true })]]) assert.equal(foot(rows), 'Checked just now. Hermes may have read the numbers up to 15 min earlier.')
  assert.doesNotMatch(foot([row({ cached: true })], { error: new Error('x') }), /pdated/)
  G.locale = 'ar'; assert.match(foot([row({ cached: true })]), /^فُحص الآن\. .*15 د/)
})

test('approvals: a chat without a title is "Untitled chat", never its raw id', () => {
  setup()
  G.answers = { active: { data: [] }, approvals: { data: [{ kind: 'command', session: { id: 'local-84f6361ee5a6e8e1', title: '' }, request_id: 'r1', command: 'ls' }] } }
  const c = page().find(n => n.props['data-card-id'] === 'approvals')
  assert.match(text([c]), /Untitled chat/); assert.doesNotMatch(JSON.stringify(all([c]).map(n => [n.props['aria-label'], text([n])])), /local-84f6/)
})
