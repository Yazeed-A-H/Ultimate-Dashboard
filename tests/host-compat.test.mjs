// Hosts older than an SDK export the plugin likes to use: host-compat.js on both hosts, and the BUILT bundle loaded the way
// Hermes loads it. The host serves `@hermes/plugin-sdk` as an ES module exporting exactly the names it has (Hermes
// apps/desktop/src/sdk/runtime.ts shimUrl), so a named import of a missing one is a SyntaxError and nothing loads.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { build } from 'esbuild'
import { options } from '../tools/build-options.mjs'
import { FLAT, FLAT_REDESIGN } from '../src/ui/i18n.js'

const NEW = ['errorPageText', 'isEditableTarget', 'OVERLAY_SURFACE_SELECTOR'] // absent at v0.23.0
const NEW_SRC = `export const errorPageText = e => (/<html/.test(e?.message) ? 'The server answered with an error page.' : null)
export const isEditableTarget = t => !!t?.isContentEditable
export const OVERLAY_SURFACE_SELECTOR = '[role="dialog"],[role="menu"],[data-radix-popper-content-wrapper]'
export const STATUSBAR_AREAS = { left: 'statusBar.left', right: 'statusBar.right' }` // 0.23.0 has this one; left out of the old stub to show that a host without it still loads

// Built from src/ in memory, so these tests follow the source; static.test.mjs checks that the committed file is the same build.
const bundleUrl = { href: 'ht-bundle:plugin' }
const bundle = (await build({ ...options, write: false, logLevel: 'silent' })).outputFiles[0].text
// The names the bundle imports by name from one specifier: what the host MUST have.
const named = spec => [...bundle.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)].filter(m => m[2] === spec).flatMap(m => m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0]))
const special = { host: 'globalThis.__h.host', queryClient: 'globalThis.__h.queryClient', atom: 'v => globalThis.__h.atom(v)', Component: 'class {}', createContext: '() => ({})' }
const moduleOf = spec => [...new Set(named(spec))].filter(n => !NEW.includes(n)).map(n => `export const ${n} = ${special[n] || '() => null'}\n`).join('')

const OLD = moduleOf('@hermes/plugin-sdk')
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('ht-bundle:')) return { url: spec, shortCircuit: true }
    if (!['@hermes/plugin-sdk', 'react', 'react/jsx-runtime'].includes(spec)) return next(spec, ctx)
    return { url: `ht-host:${spec}${/[?]new/.test(ctx.parentURL) ? '?new' : ''}`, shortCircuit: true } // ?new on the importer = a Hermes 1.1 host
  },
  load(url, ctx, next) {
    if (url.startsWith('ht-bundle:')) return { format: 'module', shortCircuit: true, source: bundle }
    if (!url.startsWith('ht-host:')) return next(url, ctx)
    const [spec, isNew] = url.slice(8).split('?')
    return { format: 'module', shortCircuit: true, source: spec === '@hermes/plugin-sdk' ? (isNew ? OLD + NEW_SRC : OLD) : moduleOf(spec) }
  }
})

const atom = v => { let x = v; const ls = new Set(); return { get: () => x, set: n => { x = n; ls.forEach(f => f(n)) }, listen: f => (ls.add(f), () => ls.delete(f)) } }
globalThis.__h = { atom, host: {}, queryClient: {} }
let overlays = []
// Just enough DOM: an overlay element with a role and children, the way Radix nests them (wrapper > content > ...).
const el = (role, ...children) => ({ getAttribute: k => (k === 'role' ? role : null), children, firstElementChild: children[0] || null })
globalThis.window = {}
globalThis.document = { hidden: false, documentElement: { dataset: {} }, head: { append() {} }, createElement: () => ({ remove() {} }), querySelector: () => null, querySelectorAll: s => (s.includes('[role="menu"]') ? overlays : []) }
const observers = new Set()
globalThis.MutationObserver = class {
  constructor(fn) { this.fn = fn }
  observe(target, o) { this.target = target; this.o = o; observers.add(this) }
  disconnect() { observers.delete(this) }
}
// What Hermes does on a classic <-> redesign switch: only the attribute on <html> changes.
const setShell = shell => {
  if (shell) document.documentElement.dataset.shell = shell; else delete document.documentElement.dataset.shell
  for (const o of [...observers]) if (o.target === document.documentElement && o.o.attributeFilter?.includes('data-shell')) o.fn([])
}

const old = await import('../src/ui/host-compat.js'), now = await import('../src/ui/host-compat.js?new')
const html = Object.assign(new Error('502: <html><body>Bad gateway</body></html>'))

test('errText: a proxy HTML page becomes the host sentence; other errors, and every error on an older host, keep their text', () => {
  assert.equal(now.errText(html), 'The server answered with an error page.')
  assert.equal(now.errText(new Error('plain')), 'plain')
  assert.equal(old.errText(html), html.message)
  assert.equal(old.errText('just text'), 'just text')
})

test('pageKeysOff: field, contenteditable the host knows, and an open overlay; an older host keeps the field check only', () => {
  const field = { closest: s => (s.includes('input') ? {} : null) }, body = { closest: () => null }, rich = { closest: () => null, isContentEditable: true }
  for (const m of [old, now]) { assert.equal(m.pageKeysOff(field), true); assert.equal(m.pageKeysOff(body), false); assert.equal(m.pageKeysOff(null), false) }
  assert.equal(now.pageKeysOff(rich), true); assert.equal(old.pageKeysOff(rich), false)
  const menu = el(null, el('menu')) // the popper wrapper around an open menu
  overlays = [menu]
  assert.equal(now.pageKeysOff(body), true); assert.equal(old.pageKeysOff(body), false)
  // A tooltip sits in the same kind of wrapper and takes no keys. Radix puts role="tooltip" on the content, or on a hidden child of it.
  for (const tip of [el(null, el('tooltip')), el(null, el(null, el(null), el('tooltip')))]) {
    overlays = [tip]; assert.equal(now.pageKeysOff(body), false, 'a tooltip alone leaves the keys on')
    overlays = [tip, menu]; assert.equal(now.pageKeysOff(body), true, 'a menu next to a tooltip still takes them')
  }
  overlays = [el('dialog', el(null, el(null, el('tooltip'))))] // a dialog that holds a tooltip is still a dialog
  assert.equal(now.pageKeysOff(body), true)
  overlays = []
})

// ---------- the built bundle ----------
function fakeCtx() {
  const on = {}, timers = [], disposers = [], live = new Set(), calls = { i18n: [], invalidated: [] }
  globalThis.__h.queryClient.invalidateQueries = q => { calls.invalidated.push([q.queryKey[1], q.refetchType]) }
  globalThis.__h.queryClient.removeQueries = () => {}
  const off = () => {}
  const reg = (...items) => { items.forEach(i => live.add(i)); return () => items.forEach(i => live.delete(i)) }
  // `live`: the contributions registered right now; `dispose`: what Hermes runs on disable.
  return { on, timers, calls, live, byId: id => [...live].find(i => i.id === id), dispose: () => disposers.forEach(f => f()), ctx: {
    source: 'plugin:ud', i18n: { register: (...a) => { calls.i18n.push(a); return off }, t: k => k, onLocaleChange: () => off },
    storage: { get: (k, d) => d, set() {} }, onDispose: f => { disposers.push(f) }, register: i => reg(i), registerMany: a => reg(...a), registerSettingsPage: p => reg(p), addEventListener: () => off,
    setTimeout: (f, ms) => { timers.push([f, ms]); return off }, setInterval: () => off, onEvent: (type, f) => { on[type] = f; return off },
    rest: async () => { throw new Error('404: no backend') }
  } }
}

test('settings page titles follow a classic / redesign switch, and the watcher ends with the plugin', async () => {
  const { default: plugin } = await import(bundleUrl.href)
  setShell(null)
  const f = fakeCtx(), before = observers.size
  f.ctx.i18n.t = k => (document.documentElement.dataset.shell === 'portal' ? 'new ' : 'old ') + k // Hermes resolves the wording at the call
  plugin.register(f.ctx)
  const titles = () => { const p = [...f.live].filter(i => i.children); assert.equal(p.length, 1, 'one settings entry'); return p[0].children.map(c => c.title) }
  assert.deepEqual(titles(), ['old s.quick', 'old s.pinned', 'old s.layouts'])
  setShell('portal'); assert.deepEqual(titles(), ['new s.quick', 'new s.pinned', 'new s.layouts'])
  setShell(null); assert.deepEqual(titles(), ['old s.quick', 'old s.pinned', 'old s.layouts'])
  f.dispose(); assert.equal(observers.size, before)
})

test('the bundle asks for no export that Hermes 0.23.0 lacks, and loads and registers there', async () => {
  assert.ok(named('@hermes/plugin-sdk').length > 20, 'found the named imports')
  assert.deepEqual(named('@hermes/plugin-sdk').filter(n => NEW.includes(n)), [])
  for (const v of ['', '?new']) {
    const { default: plugin } = await import(bundleUrl.href + v)
    const f = fakeCtx(); plugin.register(f.ctx)
    assert.equal(f.byId('status')?.area, v ? 'statusBar.right' : undefined, 'no status-bar area, no chip')
    const [base, wording] = f.calls.i18n[0]
    assert.equal(base.en.card.cron, 'Scheduled jobs', 'the plain bundles stay classic: all that 0.23.0 reads')
    assert.equal(wording.redesign.en.card.cron, 'Routines'); assert.equal(wording.redesign.ar.card.cron, 'المهام الروتينية')
  }
})

test('sessions.changed: the live list is re-read each time, the stored list, the Inbox and the Live tasks once per 10 s, and only marked old on "Only when I press Refresh"', async () => {
  const { default: plugin } = await import(bundleUrl.href)
  const f = fakeCtx(); plugin.register(f.ctx)
  f.timers.length = 0; f.calls.invalidated.length = 0
  for (let i = 0; i < 3; i++) f.on['sessions.changed']({ payload: {} })
  assert.deepEqual(f.calls.invalidated.map(x => x[0]), ['active', 'active', 'active'])
  assert.deepEqual(f.timers.map(t => t[1]), [10e3])
  f.timers.pop()[0]()
  assert.deepEqual(f.calls.invalidated.slice(3), [['sessions', 'active'], ['inbox', 'active'], ['live', 'active']], 'a finished job run is a changed chat: this is the signal of Hermes\' own Inbox too; Workers of a chat this window has not opened send no other event')
  f.on['sessions.changed']({}); assert.equal(f.timers.length, 1, 'the next change starts a new wait')
  const m = fakeCtx(); m.ctx.storage.get = (k, d) => (k === 'doc' ? { rev: 0, doc: manualDoc } : d)
  plugin.register(m.ctx); m.timers.length = 0
  m.on['sessions.changed']({}); m.timers.pop()[0]()
  assert.deepEqual(m.calls.invalidated.slice(-3), [['sessions', 'none'], ['inbox', 'none'], ['live', 'none']])
})

test('cron.changed re-reads the Inbox, projects.changed the Projects card; both only mark them old on "Only when I press Refresh"', async () => {
  const { default: plugin } = await import(bundleUrl.href)
  for (const [doc, type] of [[null, 'active'], [manualDoc, 'none']]) {
    const f = fakeCtx(); if (doc) f.ctx.storage.get = (k, d) => (k === 'doc' ? { rev: 0, doc } : d)
    plugin.register(f.ctx)
    f.calls.invalidated.length = 0; f.on['cron.changed']({ payload: {} })
    assert.deepEqual(f.calls.invalidated, [['cron', undefined], ['job-output', undefined], ['inbox', type]])
    f.calls.invalidated.length = 0; f.on['projects.changed']({ payload: {} })
    assert.deepEqual(f.calls.invalidated, [['projects', type]])
  }
})

test('approval.settled and clarify.settled re-read the live list and the approvals', async () => {
  const { default: plugin } = await import(bundleUrl.href)
  const f = fakeCtx(); plugin.register(f.ctx)
  for (const type of ['approval.settled', 'clarify.settled', 'approval.cancelled', 'message.complete']) {
    f.calls.invalidated.length = 0
    f.on[type]({ session_id: 's1', payload: { prompt_id: 'p1', execution_generation: 1 } })
    assert.deepEqual(f.calls.invalidated.map(x => x[0]), ['active', 'approvals'], type)
  }
})

test('clarify.settled drops a stored question only when it is the one that was settled', async () => {
  // $clarify is the first atom the plugin makes with an empty object: watch it through the host's atom().
  const made = [], real = globalThis.__h.atom
  globalThis.__h.atom = v => { const a = real(v); made.push([v, a]); return a }
  const { default: plugin } = await import(bundleUrl.href + '#clarify') // a fresh module instance
  globalThis.__h.atom = real
  const $clarify = made.find(([v]) => v && typeof v === 'object' && !Object.keys(v).length)[1]
  const f = fakeCtx(); plugin.register(f.ctx)
  const ask = (sid, id) => f.on['clarify.request']({ session_id: sid, payload: { request_id: id, prompt_id: id, question: 'Which one?' } })
  const settle = (sid, prompt_id) => f.on['clarify.settled']({ session_id: sid, payload: { prompt_id, execution_generation: 2 } })
  ask('s1', 'q1'); ask('s2', 'q2')
  settle('s1', 'older'); settle('s3', 'q1'); settle('s1', undefined); f.on['clarify.settled']({ session_id: 's1' })
  assert.deepEqual(Object.keys($clarify.get()), ['s1', 's2'], 'another prompt, another chat or no id changes nothing')
  settle('s1', 'q1')
  assert.deepEqual(Object.keys($clarify.get()), ['s2'])
  f.on['message.complete']({ session_id: 's2' })
  assert.deepEqual($clarify.get(), {}, 'the end of the turn still clears whatever is stored')
})

test('subagent events move Live tasks at once, then at most once a second however many arrive', async () => {
  const { default: plugin } = await import(bundleUrl.href)
  const f = fakeCtx(); plugin.register(f.ctx)
  const live = () => f.calls.invalidated.filter(x => x[0] === 'live').length, all = ['subagent.spawn_requested', 'subagent.start', 'subagent.complete']
  f.timers.length = 0; f.calls.invalidated.length = 0
  for (let i = 0; i < 10; i++) for (const type of all) f.on[type]({ session_id: 's1', payload: {} })
  assert.deepEqual(f.calls.invalidated, [['live', 'active'], ['delegation', 'active']], 'the first event refetches both, the rest wait')
  assert.deepEqual(f.timers.map(t => t[1]), [1000])
  f.timers.pop()[0](); assert.equal(live(), 2, 'one more for everything that came in between')
  assert.equal(f.timers.length, 1); f.timers.pop()[0]()
  assert.equal(live(), 2, 'nothing new came: no third refetch'); assert.equal(f.timers.length, 0)
  f.on['subagent.complete']({}); assert.equal(live(), 3, 'after a quiet second the next event is immediate again')
  // "Only when I press Refresh": the answers are marked old, not fetched.
  const m = fakeCtx(); m.ctx.storage.get = (k, d) => (k === 'doc' ? { rev: 0, doc: manualDoc } : d)
  plugin.register(m.ctx); m.on['subagent.start']({})
  assert.deepEqual(m.calls.invalidated, [['live', 'none'], ['delegation', 'none']])
})
const { createStore } = await import('../src/state/store.js')
const manualDoc = (() => { const s = createStore(); s.setPref('refresh', 'manual'); return s.persistable() })()

// ---------- redesign wording ----------
const text = v => (typeof v === 'function' ? [0, 1, 2, 3, 11, 100].map(n => v({ n })).join(' | ') : v)
test('redesign layer: only strings that differ, same placeholders, no classic noun left except the named keeps', () => {
  for (const l of ['en', 'ar']) for (const [k, v] of Object.entries(FLAT_REDESIGN[l])) {
    assert.ok(k in FLAT[l], `${l} ${k} exists in the base`)
    assert.equal(typeof v, typeof FLAT[l][k], `${l} ${k}`); assert.notEqual(text(v), text(FLAT[l][k]), `${l} ${k} repeats the base`)
    assert.deepEqual(text(v).match(/\{\w+\}/g), text(FLAT[l][k]).match(/\{\w+\}/g), `${l} ${k}`)
  }
  assert.deepEqual(Object.keys(FLAT_REDESIGN.ar).filter(k => !(k in FLAT_REDESIGN.en)), [])
  // Plan-usage windows and the gateway.log file are not chats or machines; `{job}` is a placeholder name.
  const KEEP = ['u.w.session', 'u.w.currentSession', 'lg.gateway']
  const left = (l, re) => Object.keys(FLAT[l]).filter(k => !KEEP.includes(k) && re.test(text(FLAT_REDESIGN[l][k] ?? FLAT[l][k]).replace(/\{\w+\}/g, '')))
  assert.deepEqual(left('en', /\b(bots?|profiles?|gateways?|cron|jobs?|sessions?)\b/i), [])
  assert.deepEqual(left('ar', /جلس|بواب|المجدولة|مهام مجدولة|مهمة مجدولة/), [])
})
