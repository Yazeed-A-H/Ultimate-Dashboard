// Each machine and agent keeps its own layout copy, sync state and query answers. The whole plugin from src/ against a fake Hermes:
// host.state, a ctx.rest that picks its backend when the call is made (as pluginRest does), one fake backend per place. Nothing here touches Hermes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { build } from 'esbuild'
import { options, root } from '../tools/build-options.mjs'
import { FLAT, FLAT_REDESIGN } from '../src/ui/i18n.js'

const code = (await build({ ...options, entryPoints: undefined, outfile: undefined, write: false, logLevel: 'silent', stdin: { resolveDir: root, contents: `
export { default as plugin } from './src/ui/index.jsx'
export { R, $doc, $editing, $sync, $dlg, pull } from './src/ui/runtime.js'
export * as data from './src/ui/data.js'
export { removeShortcut } from './src/ui/quick.js'
export { General, LayoutsPage } from './src/ui/settings.jsx'
export { createStore } from './src/state/store.js'` } })).outputFiles[0].text

const G = globalThis.__p = { host: {}, queries: [], answers: {}, reset: [], effects: null }
const names = [...new Set([...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@hermes\/plugin-sdk"/g)].flatMap(m => m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0])))]
const SDK = {
  host: 'G.host', useValue: 'a => a.get()', useI18n: "() => ({ locale: 'en' })", usePluginI18n: '() => k => G.text?.[k] ?? k', cn: '(...a) => a.filter(Boolean).join(" ")',
  // like nanostores: a set to the same value tells nobody
  atom: 'v => { let x = v; const ls = new Set(); const add = f => (ls.add(f), () => ls.delete(f)); return { get: () => x, set: n => { if (n === x) return; x = n; ls.forEach(f => f(n)) }, listen: add } }',
  useQuery: 'o => { G.queries.push(o); return { isSuccess: true, isLoading: false, refetch() {}, dataUpdatedAt: Date.now(), ...G.answers[o.queryKey[1]] } }',
  useQueryClient: '() => ({})', queryClient: '{ invalidateQueries() {}, removeQueries() {}, resetQueries: q => { G.reset.push(q.queryKey) } }', usePortalShell: '() => false', pluginSettingsHref: '() => "/settings"'
}
const REACT = `const G = globalThis.__p
export class Component { constructor(p) { this.props = p } }
export const createContext = v => { const c = { stack: [v] }; c.Provider = { ctx: c }; return c }
export const useContext = c => c.stack.at(-1)
export const useState = v => [typeof v === 'function' ? v() : v, () => {}], useReducer = (f, v) => [v, () => {}], useRef = v => ({ current: v })
export const useMemo = f => f(), useCallback = f => f, useEffect = f => { G.effects?.push(f) }, Children = { toArray: c => [c].flat(9).filter(x => x != null && x !== false) }`
const STUB = { '@hermes/plugin-sdk': 'const G = globalThis.__p\n' + names.map(n => `export const ${n} = ${SDK[n] || JSON.stringify(n)}`).join('\n'), react: REACT, 'react/jsx-runtime': 'export const jsx = (type, props, key) => ({ type, props, key }), jsxs = jsx, Fragment = "fragment"' }
registerHooks({
  resolve: (spec, ctx, next) => (spec === 'ht-places' || STUB[spec] ? { url: 'ht-p:' + spec, shortCircuit: true } : next(spec, ctx)),
  load: (url, ctx, next) => (url.startsWith('ht-p:') ? { format: 'module', shortCircuit: true, source: url === 'ht-p:ht-places' ? code : STUB[url.slice(5)] } : next(url, ctx))
})
globalThis.window = {}
globalThis.location = { hash: '#/ultimate-dashboard' }
globalThis.document = { hidden: false, documentElement: { dir: 'ltr', lang: 'en' }, head: { append() {} }, createElement: () => ({ remove() {} }), querySelector: () => null, querySelectorAll: () => [] }
const M = await import('ht-places')

// ---------- the fake Hermes ----------
// W is what the app knows; host.state reads it, so a listener of one atom reads consistent values (as with computed atoms).
const W = {}
const watched = (read) => { const ls = new Set(); return { get: read, listen: f => (ls.add(f), () => ls.delete(f)), tell: () => ls.forEach(f => f(read())), ls } }
const STATE = {
  connectionId: watched(() => W.connectionId), profile: watched(() => W.profile), focusedSessionOwner: watched(() => W.owner),
  gatewayProfile: watched(() => W.gatewayProfile), focusedStoredSessionId: watched(() => null)
}
const go = patch => {
  const before = Object.values(STATE).map(a => a.get())
  Object.assign(W, patch)
  Object.values(STATE).forEach((a, i) => { if (a.get() !== before[i]) a.tell() })
}
// Where pluginRest sends a call made now. stable: Hermes 1.1.0 to 1.1.2, where an unowned chat's call goes to the window's agent
// although `profile` names the chat's. route: Hermes has moved its requests and not yet published where to.
const scope = () => W.route || `${W.owner?.connectionId || W.connectionId || 'local'}::${W.owner?.profile || (W.stable ? W.gatewayProfile : W.profile) || 'default'}`
const A = 'local::default', B = 'local::work'
// A chat of work in front, not owned by any machine, with the window on default.
const STABLE = { stable: true, profile: 'work', gatewayProfile: 'default', owner: null }
const toWindowWork = () => go({ gatewayProfile: 'work' })
const toA = () => go({ profile: 'default', owner: { connectionId: 'local', profile: 'default' } })
const toB = () => go({ profile: 'work', owner: { connectionId: 'local', profile: 'work' } })

const tick = () => new Promise(r => setImmediate(r))
const settle = async () => { for (let i = 0; i < 8; i++) await tick() }
const gate = () => { let open; const wait = new Promise(r => (open = r)); return { wait, open } }
const layout = (mark, more = s => s) => { const s = M.createStore(); s.setPref('name', mark); s.addShortcut({ label: mark, prompt: `prompt ${mark}` }); s.seedShortcuts([]); more(s); return s.persistable() }

let world, clock = 1000 // one gateway clock for every fake: no two saves share a time, in any file, and the machine history in data.js outlives a reload
function hermes({ backends = {}, disk = new Map(), at = {} } = {}) {
  world?.dispose()
  const calls = [], notes = [], timers = new Set(), disposers = [], on = {}, live = new Set()
  const H = { calls, notes, disk, on, live, backends, timers }
  H.backend = p => (backends[p] ||= { rev: 0, doc: null })
  const times = Object.values(backends).filter(b => b.doc).map(b => b.at)
  assert.equal(new Set(times).size, times.length, 'two files with one save time are one and the same save')
  const rest = async (path, opts = {}) => {
    const p = scope(), b = H.backend(p), method = opts.method || 'GET' // the target is picked now, whatever happens before the answer
    const store = b.plain ? {} : { store: (b.store ||= `file of ${p}`) } // plain: a backend from before `store`
    calls.push({ p, method, path, body: opts.body && structuredClone(opts.body) })
    if (b.fail) throw new Error(b.fail)
    if (path === '/health') { if (b.healthGate) await b.healthGate; return { version: '9.9' } }
    if (path !== '/state') return { available: true, hostname: 'box', at: ++clock, cpu_percent: p.startsWith('local') ? 11 : 77, memory: { percent: 1 } }
    if (method === 'PUT') {
      if (b.putGate) await b.putGate
      if (b.fail) throw new Error(b.fail)
      const other = !b.plain && 'store' in opts.body && opts.body.store !== b.store
      if (other || opts.body.base_rev !== b.rev) return { conflict: true, rev: b.rev, updated_at: b.at, doc: b.doc && structuredClone(b.doc), ...store }
      b.rev++; b.doc = structuredClone(opts.body.doc); b.at = ++clock
      if (b.lose) { b.lose = false; throw new Error('timeout of 15000ms exceeded') } // accepted, and the answer is lost
      return { rev: b.rev, updated_at: b.at, ...store }
    }
    const snap = { rev: b.rev, updated_at: b.at, doc: b.doc && structuredClone(b.doc), ...store }
    if (b.getGate) await b.getGate
    return snap
  }
  Object.assign(W, { connectionId: 'local', profile: 'default', gatewayProfile: 'default', owner: { connectionId: 'local', profile: 'default' }, stable: false, route: null, ...at })
  for (const a of Object.values(STATE)) a.ls.clear()
  Object.assign(G, { answers: {}, effects: null, text: null }); G.queries.length = 0; G.reset.length = 0
  Object.assign(G.host, { state: STATE, navigate() {}, notify: m => notes.push(m), openSession: async () => {}, request: async () => ({}), openWorkspace: undefined, i18n: undefined })
  const reg = (...i) => { i.forEach(x => live.add(x)); return () => i.forEach(x => live.delete(x)) }, off = () => {}
  M.$sync.set({ backend: 'unknown', version: null, error: null }) // as on a fresh load of the module
  M.plugin.register({
    source: 'plugin:ud', rest, i18n: { register: () => off, t: k => k, onLocaleChange: () => off },
    storage: { get: (k, d) => (disk.has(k) ? JSON.parse(disk.get(k)) : d), set: (k, v) => disk.set(k, JSON.stringify(v)), remove: k => disk.delete(k) },
    onDispose: f => disposers.push(f), register: i => reg(i), registerMany: a => reg(...a), registerSettingsPage: p => reg(p), addEventListener: () => off,
    setTimeout: (f, ms) => { const t = { f, ms }; timers.add(t); return () => timers.delete(t) }, setInterval: () => off, onEvent: (type, f) => { on[type] = f; return off }
  })
  H.flush = async (max = 50) => { await settle(); while (timers.size && max--) { const [t] = timers; timers.delete(t); t.f(); await settle() } }
  H.dispose = () => { disposers.splice(0).forEach(f => f()); timers.clear() }
  H.copy = p => JSON.parse(disk.get(`doc:${p.split('::').map(encodeURIComponent).join('::')}`) ?? 'null')
  H.puts = p => calls.filter(c => c.method === 'PUT' && c.p === p)
  H.gets = p => calls.filter(c => c.path === '/state' && c.method === 'GET' && c.p === p).length
  H.byId = id => [...live].find(i => i.id === id)
  return (world = H)
}
const name = () => M.$doc.get().prefs.name
const labels = d => d.shortcuts.map(s => s.label)

// ---------- a drawing of the tree ----------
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
const mount = drawn => { G.effects = []; const out = drawn(), run = G.effects; G.effects = null; run.forEach(f => f()); return out }

// ---------- 1 and 2: each place has its own layout ----------
test('places: A -> B -> A brings each layout back; an empty backend of B gets its default layout and never a word of A', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA-SECRET') } } })
  await H.flush()
  assert.equal(name(), 'ALPHA-SECRET')
  const file = JSON.stringify(H.backends[A])
  toB(); await H.flush()
  assert.equal(name(), '', 'B starts with the default layout')
  assert.equal(H.backends[B].rev, 1); assert.deepEqual(H.backends[B].doc, M.createStore().persistable())
  M.R.store.setPref('name', 'BRAVO'); await H.flush()
  toA(); await H.flush()
  assert.equal(name(), 'ALPHA-SECRET'); assert.equal(M.R.store.get(), M.$doc.get())
  toB(); await H.flush()
  assert.equal(name(), 'BRAVO'); assert.equal(H.backends[B].doc.prefs.name, 'BRAVO')
  for (const c of H.puts(B)) assert.doesNotMatch(JSON.stringify(c.body), /ALPHA-SECRET/)
  assert.doesNotMatch(JSON.stringify(H.copy(B)), /ALPHA-SECRET/)
  assert.equal(H.puts(A).length, 0); assert.equal(JSON.stringify(H.backends[A]), file, 'A\'s file is unchanged')
})

test('places: two machines with an agent of the same name stay apart', async () => {
  const m1 = 'm1::default', m2 = 'm2::default'
  const H = hermes({ at: { connectionId: 'm1', owner: { connectionId: 'm1', profile: 'default' } }, backends: { [m1]: { rev: 2, at: 1, doc: layout('ONE') }, [m2]: { rev: 2, at: 2, doc: layout('TWO') } } })
  await H.flush()
  assert.equal(name(), 'ONE')
  go({ owner: { connectionId: 'm2', profile: 'default' } }); await H.flush() // a chat of the other machine in front
  assert.equal(name(), 'TWO'); assert.equal(H.copy(m2).doc.prefs.name, 'TWO')
  M.R.store.setPref('range', '7d'); await H.flush()
  go({ owner: { connectionId: 'm1', profile: 'default' } }); await H.flush()
  assert.equal(name(), 'ONE'); assert.equal(M.$doc.get().prefs.range, 'today')
  assert.equal(H.backends[m2].doc.prefs.range, '7d'); assert.equal(H.puts(m1).length, 0); assert.equal(H.copy(m1).doc.prefs.name, 'ONE')
})

// ---------- 3 and 4: a change stays with its place ----------
for (const [how, before] of [['whose save timer has not fired', async () => {}], ['whose save failed', async (H) => { H.backends[A].fail = '500 boom'; await H.flush(); assert.match(M.$sync.get().error, /boom/); H.backends[A].fail = null }]]) {
  test(`places: a change of A ${how} when B comes to the front is not sent to B, and is saved in A after the return`, async () => {
    const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 2, at: 2, doc: layout('BRAVO') } } })
    await H.flush()
    M.R.store.setPref('name', 'ALPHA-CHANGED')
    await before(H)
    toB(); await H.flush()
    assert.equal(name(), 'BRAVO'); assert.equal(H.puts(B).length, 0); assert.equal(H.backends[B].doc.prefs.name, 'BRAVO')
    assert.equal(M.$sync.get().error, null, 'B has no error of A')
    assert.equal(H.copy(A).clean, false); assert.equal(H.copy(A).doc.prefs.name, 'ALPHA-CHANGED')
    toA(); await H.flush()
    assert.equal(name(), 'ALPHA-CHANGED'); assert.equal(H.backends[A].doc.prefs.name, 'ALPHA-CHANGED'); assert.equal(H.copy(A).clean, true)
    assert.equal(H.puts(B).length, 0)
  })
}

test('places: the first PUT conflicts and B comes to the front: the second is not sent; after the return the change is merged and saved', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 2, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  const held = gate(); H.backends[A].putGate = held.wait
  M.R.store.setPref('range', '7d'); await H.flush()
  assert.equal(H.puts(A).length, 1)
  Object.assign(H.backends[A], { rev: 5, at: 50, doc: layout('ALPHA-OTHER-WINDOW') }) // another window saved meanwhile
  toB(); await H.flush()
  H.backends[A].putGate = null; held.open(); await H.flush()
  assert.equal(H.puts(A).length, 1, 'no second PUT while B is in front'); assert.equal(H.puts(B).length, 0)
  assert.equal(name(), 'BRAVO'); assert.equal(M.$sync.get().error, null); assert.equal(H.notes.length, 0, 'no message about A over B')
  toA(); await H.flush()
  assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.equal(H.backends[A].doc.prefs.name, 'ALPHA-OTHER-WINDOW')
  assert.equal(M.$doc.get().prefs.range, '7d'); assert.equal(name(), 'ALPHA-OTHER-WINDOW'); assert.equal(H.puts(B).length, 0)
})

test('places: a conflict on the second PUT that answers after the switch keeps A\'s change for the return, without a message over B', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') } } })
  await H.flush()
  let n = 0; const held = gate(), be = H.backends[A]
  Object.defineProperty(be, 'putGate', { configurable: true, get: () => (++n === 2 ? held.wait : null) })
  Object.assign(be, { rev: 5, at: 50, doc: layout('ALPHA-OTHER') })
  M.R.store.setPref('range', '7d'); await H.flush()
  assert.equal(H.puts(A).length, 2, 'the retry is on its way')
  toB(); await H.flush()
  Object.assign(be, { rev: 6, at: 60 }); held.open(); await H.flush()
  assert.equal(H.notes.length, 0); assert.equal(name(), '')
  toA(); await H.flush()
  assert.equal(be.doc.prefs.range, '7d'); assert.equal(be.doc.prefs.name, 'ALPHA-OTHER')
})

test('places: a save of a disabled instance that conflicts after the reload sends no second PUT over the new instance\'s change', async () => {
  const backends = { [A]: { rev: 4, at: 1, doc: layout('ALPHA') } }, disk = new Map()
  let H = hermes({ disk, backends })
  await H.flush()
  const held = gate(); backends[A].putGate = held.wait
  M.R.store.setPref('range', '7d'); await H.flush()
  backends[A].putGate = null
  H = hermes({ disk, backends }) // disable, enable
  await H.flush()
  M.R.store.setPref('range', '30d'); await H.flush()
  assert.equal(backends[A].doc.prefs.range, '30d')
  const sent = H.puts(A).length
  held.open(); await H.flush()
  assert.equal(backends[A].doc.prefs.range, '30d'); assert.equal(M.$doc.get().prefs.range, '30d'); assert.equal(H.puts(A).length, sent, 'nothing more is sent')
})

// ---------- 5, 6: answers belong to the place they were asked for ----------
test('places: a GET of A that answers after the switch goes into A\'s copy; the screen shows B', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 2, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  Object.assign(H.backends[A], { rev: 5, at: 50, doc: layout('ALPHA-NEWER') })
  const held = gate(); H.backends[A].getGate = held.wait
  const p = M.pull(); await settle()
  toB(); await H.flush()
  held.open(); await p; await H.flush()
  assert.equal(H.copy(A).doc.prefs.name, 'ALPHA-NEWER'); assert.equal(name(), 'BRAVO'); assert.equal(M.R.store.get().prefs.name, 'BRAVO')
  assert.equal(H.copy(B).doc.prefs.name, 'BRAVO'); assert.equal(H.puts(A).length + H.puts(B).length, 0)
})

test('places: /health of A is not asked once B is in front', async () => {
  const held = gate(), H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA'), getGate: held.wait } } })
  await settle()
  toB(); await H.flush()
  held.open(); await H.flush()
  assert.deepEqual(H.calls.filter(c => c.path === '/health').map(c => c.p), [B])
  assert.equal(H.copy(A).doc.prefs.name, 'ALPHA', 'the answer still goes into A')
})

test('places: B without a backend shows its default layout and "off"; back in A it is on after one pull', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { fail: '404 Not Found' } } })
  await H.flush()
  toB(); await H.flush()
  assert.equal(M.$sync.get().backend, 'off'); assert.equal(name(), '')
  const gets = H.gets(A)
  toA(); await H.flush()
  assert.equal(M.$sync.get().backend, 'on'); assert.equal(name(), 'ALPHA'); assert.equal(H.gets(A), gets + 1); assert.equal(H.puts(A).length, 0)
})

// ---------- 7: the old shared copy ----------
const old = (doc, more = { clean: true }) => new Map([['doc', JSON.stringify({ rev: 4, doc, upd: 1, ...more })]])
const never = doc => old(doc, { rev: 0, upd: undefined, clean: true }) // a copy no backend ever confirmed

test('old copy: the first place whose backend answers takes it, then the key is gone and the next place does not get it', async () => {
  const H = hermes({ disk: never(layout('SHARED')) })
  await H.flush()
  assert.equal(name(), 'SHARED'); assert.equal(H.disk.has('doc'), false); assert.equal(H.copy(A).doc.prefs.name, 'SHARED')
  assert.equal(H.backends[A].doc.prefs.name, 'SHARED', 'its empty backend gets it')
  toB(); await H.flush()
  assert.equal(name(), ''); assert.doesNotMatch(JSON.stringify(H.puts(B)), /SHARED/)
})

test('old copy: while no backend answers it stays, also over a reload; the place that answers takes it and the others start fresh', async () => {
  const doc = layout('SHARED'), disk = old(doc), off = () => ({ fail: '404 Not Found' })
  let H = hermes({ disk, backends: { [A]: off(), [B]: off() } })
  await H.flush()
  assert.equal(name(), 'SHARED'); assert.equal(disk.has('doc'), true)
  toB(); await H.flush()
  assert.equal(name(), 'SHARED', 'a layout that lives only on the device is not lost'); assert.equal(disk.has('doc'), true)
  H = hermes({ disk, backends: { [A]: off(), [B]: { rev: 4, at: 1, doc } } }) // reload, then B answers: the copy is its own
  await H.flush()
  assert.equal(name(), 'SHARED'); assert.equal(disk.has('doc'), true)
  toB(); await H.flush()
  assert.equal(disk.has('doc'), false); assert.equal(H.copy(B).doc.prefs.name, 'SHARED')
  H.backends[A] = { rev: 0, doc: null }
  toA(); await H.flush()
  assert.equal(name(), '', 'A only borrowed it'); assert.doesNotMatch(JSON.stringify(H.puts(A)), /SHARED/)
})

test('old copy: a late answer takes it while a place that only borrowed it is on screen: that place shows its default at once', async () => {
  const held = gate(), H = hermes({ disk: never(layout('SHARED')), at: { profile: 'work', owner: { connectionId: 'local', profile: 'work' } }, backends: { [B]: { rev: 0, doc: null, getGate: held.wait }, [A]: { fail: '404 Not Found' } } })
  await settle()
  toA(); await H.flush()
  assert.equal(name(), 'SHARED')
  held.open(); await H.flush()
  assert.equal(H.disk.has('doc'), false); assert.equal(name(), ''); assert.equal(M.R.store.get().prefs.name, '')
})

// The old shared copy with a change its backend never confirmed.
const unsaved = () => { const base = layout('SHARED'), mine = M.createStore(base); mine.setPref('range', '7d'); return { base, disk: old(mine.persistable(), { clean: false, base: JSON.stringify(base) }) } }

test('old copy: an unsaved change in it is saved when its own backend still holds what it was confirmed with', async () => {
  const { base, disk } = unsaved()
  const H = hermes({ disk, backends: { [A]: { rev: 4, at: 1, doc: base } } })
  await H.flush()
  assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.equal(H.disk.has('doc'), false); assert.equal(H.notes.length, 0)
})

for (const [how, doc] of [['empty', () => ({ rev: 0, doc: null })], ['holding a document', () => ({ rev: 4, at: 3, doc: layout('BRAVO') })]]) {
  test(`old copy: another agent's backend answers first, ${how}: nothing of the copy is sent, the old key is gone`, async () => {
    const { base, disk } = unsaved()
    const H = hermes({ disk, at: { profile: 'work', owner: { connectionId: 'local', profile: 'work' } }, backends: { [B]: doc(), [A]: { rev: 4, at: 1, doc: base } } })
    const was = how === 'empty' ? '' : 'BRAVO'
    await H.flush()
    assert.doesNotMatch(JSON.stringify(H.puts(B)), /SHARED/); assert.equal(disk.has('doc'), false)
    assert.equal(name(), was); assert.equal(M.$doc.get().prefs.range, 'today'); assert.doesNotMatch(JSON.stringify(H.copy(B)), /SHARED/)
    assert.deepEqual(H.notes.map(n => n.message), ['sync.conflict'], 'the change that is lost is said')
    toA(); await H.flush()
    assert.equal(name(), 'SHARED', 'its own backend has it')
  })
}

test('old copy: a change made on it while no backend answers goes to its own backend only', async () => {
  const doc = layout('SHARED'), H = hermes({ disk: old(doc), backends: { [A]: { fail: '404 Not Found' } } })
  await H.flush()
  M.R.store.setPref('range', '7d')
  Object.assign(H.backends[A], { fail: null, rev: 4, at: 1, doc })
  toB(); await H.flush() // B's backend answers first
  toA(); await H.flush()
  assert.equal(name(), 'SHARED'); assert.equal(M.$doc.get().prefs.range, '7d'); assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.equal(H.disk.has('doc'), false)
  assert.doesNotMatch(JSON.stringify(H.puts(B)), /SHARED/)
})

// `doc` written again by 0.6.1 after a step back: a newer save of default's file, beside default's own older copy.
const steppedBack = () => {
  const was = layout('ALPHA'), now = layout('ALPHA-NEWER'), disk = old(now, { rev: 5, upd: 2, clean: true })
  disk.set('doc:local::default', JSON.stringify({ rev: 4, doc: was, upd: 1, clean: true, base: JSON.stringify(was), of: 'file of local::default' }))
  return { now, disk }
}

test('old copy written again by 0.6.1: the first answer ends it, and an agent without a copy shows nothing of it', async () => {
  const { now, disk } = steppedBack()
  const H = hermes({ disk, backends: { [A]: { rev: 5, at: 2, doc: now }, [B]: { fail: '404 Not Found' } } })
  await H.flush()
  assert.equal(disk.has('doc'), false); assert.equal(name(), 'ALPHA-NEWER')
  toB(); await H.flush()
  assert.equal(name(), ''); assert.doesNotMatch(JSON.stringify(M.$doc.get()), /ALPHA/)
})

test('old copy written again by 0.6.1: the first answer is that of an agent without a copy of its own', async () => {
  const { now, disk } = steppedBack()
  const H = hermes({ disk, at: { profile: 'work', owner: { connectionId: 'local', profile: 'work' } }, backends: { [B]: { rev: 4, at: 3, doc: layout('BRAVO') }, [A]: { rev: 5, at: 2, doc: now } } })
  await H.flush()
  assert.equal(disk.has('doc'), false); assert.equal(name(), 'BRAVO'); assert.doesNotMatch(JSON.stringify([H.puts(B), M.$doc.get(), H.copy(B)]), /ALPHA/)
  toA(); await H.flush()
  assert.equal(name(), 'ALPHA-NEWER'); assert.equal(H.notes.length, 0)
})

test('a poll where nothing changed writes nothing to the storage', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') } } })
  await H.flush()
  const writes = []
  for (const m of ['set', 'delete']) H.disk[m] = (...a) => { writes.push(`${m} ${a[0]}`); return Map.prototype[m].apply(H.disk, a) }
  await M.pull(); await H.flush()
  assert.deepEqual(writes, [])
})

test('storage full, at the first answer and at the polls after it: the old key stays with its unsaved change, and goes once there is room', async () => {
  const { base, disk } = unsaved(), set = disk.set.bind(disk)
  disk.set = (k, v) => { if (k.startsWith('doc:')) throw new Error('QuotaExceededError'); return set(k, v) }
  const H = hermes({ disk, backends: { [A]: { rev: 4, at: 1, doc: base, putGate: new Promise(() => {}) } } }) // the save never lands
  await H.flush(); await M.pull(); await H.flush(); await M.pull(); await H.flush()
  assert.equal(JSON.parse(disk.get('doc') ?? 'null')?.doc.prefs.range, '7d')
  disk.set = set
  await M.pull(); await settle()
  assert.equal(disk.has('doc'), false); assert.equal(H.copy(A).doc.prefs.range, '7d')
})

// ---------- 11: Hermes can name another agent than the one ctx.rest reaches ----------
const noSecret = (H, p) => { for (const c of H.puts(p)) assert.doesNotMatch(JSON.stringify(c.body), /ALPHA/, `a PUT to ${p} holds a text of default`) }

test('store: stable Hermes, the window moves to an agent with an empty backend: no PUT to it holds a text of default', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { rev: 3, at: 1, doc: layout('ALPHA-SECRET') }, [B]: { rev: 0, doc: null } } })
  await H.flush()
  assert.equal(name(), 'ALPHA-SECRET', 'the chat of work shows what ctx.rest reaches')
  M.R.store.setPref('range', '7d'); await H.flush()
  assert.equal(H.backends[A].doc.prefs.range, '7d', 'the change is in default\'s backend')
  toWindowWork(); await H.flush()
  await M.pull(); await H.flush() // and the 30 s timer
  noSecret(H, B)
  assert.equal(name(), ''); assert.equal(M.$doc.get().prefs.range, 'today'); assert.deepEqual(H.backends[B].doc, M.createStore().persistable())
  assert.equal(H.notes.length, 0, 'nothing unsaved was lost')
})

test('store: stable Hermes, the window moves to an agent with its own layout: it is shown and its file is unchanged; an old Undo does not reach it', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { rev: 3, at: 1, doc: layout('ALPHA-SECRET') }, [B]: { rev: 8, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  M.removeShortcut(M.R.store.get().shortcuts[0]); await H.flush()
  const file = () => JSON.stringify([H.backends[B].rev, H.backends[B].doc]), was = file()
  toWindowWork(); await H.flush()
  assert.equal(name(), 'BRAVO')
  H.notes[0].action.onClick(); await H.flush()
  assert.equal(file(), was); assert.deepEqual(labels(M.$doc.get()), ['BRAVO']); assert.deepEqual(labels(H.copy(B).doc), ['BRAVO'])
  noSecret(H, B)
})

test('store: same rev in both files and a save that fires after the target moved: refused, the file is unchanged, and it ends', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 4, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  const file = JSON.stringify(H.backends[B].doc), n = H.calls.length
  M.R.store.setPref('range', '7d') // the save timer is armed
  toWindowWork(); await H.flush()
  assert.equal(JSON.stringify(H.backends[B].doc), file); assert.equal(H.backends[B].rev, 4)
  assert.deepEqual(H.calls.slice(n).map(c => `${c.method} ${c.path}`), ['PUT /state', 'GET /state', 'GET /health'])
  assert.equal(name(), 'BRAVO'); assert.equal(H.copy(B).doc.prefs.name, 'BRAVO')
  assert.deepEqual(H.notes.map(x => x.message), ['sync.conflict'])
  assert.equal(M.$sync.get().error, null); assert.equal(H.timers.size, 0, 'no loop')
})

test('store: a save that is still out when its copy is dropped is not merged and sent under the new file\'s name', async () => {
  const H = hermes({ at: { ...STABLE, gatewayProfile: 'work' }, backends: { [B]: { rev: 4, at: 1, doc: layout('ALPHA') }, [A]: { rev: 2, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  const held = gate(); H.backends[A].putGate = held.wait
  go({ gatewayProfile: 'default' }) // the requests now reach default's file
  M.R.store.setPref('range', '7d')
  const save = [...H.timers].find(t => t.ms === 400); H.timers.delete(save); save.f(); await settle()
  await H.flush() // the delayed pull answers before the save does
  assert.equal(name(), 'BRAVO')
  H.backends[A].putGate = null; held.open(); await H.flush()
  assert.equal(H.backends[A].rev, 2); assert.equal(H.backends[A].doc.prefs.name, 'BRAVO'); assert.equal(name(), 'BRAVO')
  assert.doesNotMatch(JSON.stringify([H.backends[A].doc, H.copy(B).doc]), /ALPHA/)
})

test('store: requests move to another machine before its name is published: one pull, for the right place', async () => {
  const m2 = 'm2::work'
  const H = hermes({ at: { owner: null }, backends: { [A]: { rev: 2, at: 1, doc: layout('ALPHA') }, [m2]: { rev: 2, at: 2, doc: layout('REMOTE') } } })
  await H.flush()
  const n = H.calls.length
  W.route = m2
  go({ profile: 'work', gatewayProfile: 'work' })
  go({ connectionId: 'm2' })
  W.route = null
  await H.flush()
  assert.deepEqual(H.calls.slice(n).filter(c => c.path === '/state').map(c => `${c.method} ${c.p}`), [`GET ${m2}`])
  assert.equal(name(), 'REMOTE'); assert.equal(H.copy(B), null, 'nothing of the other machine is stored for the agent in between')
})

test('store: the machine is named late at the start: no reset, and the copy made meanwhile is never sent to the real local backend', async () => {
  const m2 = 'm2::default'
  const H = hermes({ at: { connectionId: null, owner: null, route: m2 }, backends: { [m2]: { rev: 3, at: 1, doc: layout('ALPHA-REMOTE') }, [A]: { rev: 0, doc: null } } })
  await H.flush()
  assert.equal(name(), 'ALPHA-REMOTE')
  W.route = null; go({ connectionId: 'm2' }); await H.flush()
  assert.equal(G.reset.length, 0); assert.equal(name(), 'ALPHA-REMOTE')
  go({ connectionId: 'local' }); await H.flush()
  await M.pull(); await H.flush()
  noSecret(H, A)
  assert.equal(name(), '')
})

test('store: a lost state.json is healed from the copy of the same file, also after a reload', async () => {
  const disk = new Map(), backends = { [A]: { rev: 4, at: 1, doc: layout('ALPHA') } }
  let H = hermes({ disk, backends })
  await H.flush()
  Object.assign(backends[A], { rev: 0, doc: null, at: null })
  H = hermes({ disk, backends })
  await H.flush()
  assert.equal(backends[A].doc.prefs.name, 'ALPHA'); assert.equal(H.notes.length, 0)
})

test('store: an edit session over an answer of another file is kept until Done, then the answer\'s layout and the notice', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 4, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  const file = JSON.stringify(H.backends[B].doc)
  M.R.store.beginEdit(); M.R.store.removeCard('approvals'); await H.flush()
  toWindowWork(); await H.flush()
  assert.equal(M.R.store.isEditing(), true); assert.equal(name(), 'ALPHA'); assert.ok(!M.R.store.activeView().cards.some(c => c.id === 'approvals'))
  assert.equal(H.notes.length, 0); assert.equal(JSON.stringify(H.backends[B].doc), file)
  M.R.store.commitEdit(); await H.flush()
  assert.equal(M.R.store.isEditing(), false); assert.equal(name(), 'BRAVO'); assert.ok(M.R.store.activeView().cards.some(c => c.id === 'approvals'))
  assert.equal(JSON.stringify(H.backends[B].doc), file); assert.deepEqual(H.notes.map(x => x.message), ['sync.conflict'])
})

test('store: a Cancel of such an edit session asks again at once, with no notice', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 4, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  M.R.store.beginEdit(); M.R.store.removeCard('approvals')
  toWindowWork(); await H.flush()
  M.R.store.cancelEdit(); await H.flush()
  assert.equal(name(), 'BRAVO'); assert.equal(H.notes.length, 0); noSecret(H, B)
})

test('store: a copy confirmed by a backend without "store" is not given to another file that names one', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { plain: true, rev: 3, at: 1, doc: layout('ALPHA') }, [B]: { rev: 0, doc: null } } })
  await H.flush()
  toWindowWork(); await H.flush()
  await M.pull(); await H.flush()
  noSecret(H, B); assert.equal(name(), '')
})

// ---------- 12 ----------
test('switches: five within 300 ms ask once', async () => {
  const H = hermes()
  await H.flush()
  const n = H.calls.length
  for (const p of ['work', 'third', 'default', 'fourth', 'work']) { go({ profile: p, owner: { connectionId: 'local', profile: p } }); await settle() }
  assert.equal(H.calls.length, n, 'not yet')
  assert.deepEqual([...H.timers].map(t => t.ms), [300])
  await H.flush()
  assert.deepEqual(H.calls.slice(n).filter(c => c.path === '/state' && c.method === 'GET').map(c => c.p), [B])
})

// ---------- a renamed machine: another name over the same file ----------
const rename = H => { H.backends[A].store = 'the same file, another hostname' }
const renamable = async () => { const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') } } }); await H.flush(); return H }

test('renamed: an unsaved change is saved without a notice, in the same store, and its Undo still works', async () => {
  const H = await renamable(), store = M.R.store
  rename(H)
  M.removeShortcut(store.get().shortcuts[0]); await H.flush()
  assert.deepEqual(labels(H.backends[A].doc), []); assert.deepEqual(H.notes.map(n => n.message), ['s.removed']); assert.equal(M.R.store, store)
  H.notes[0].action.onClick(); await H.flush()
  assert.deepEqual(labels(H.backends[A].doc), ['ALPHA']); assert.equal(H.copy(A).of, H.backends[A].store); assert.equal(H.timers.size, 0)
})

for (const [how, between] of [['asked for again during it', async H => { await M.pull(); await H.flush() }], ['not asked for before Done', async () => {}]]) {
  test(`renamed: an edit session survives, ${how}, and Done saves it`, async () => {
    const H = await renamable(), store = M.R.store
    store.beginEdit(); store.removeCard('approvals')
    rename(H); await between(H)
    assert.equal(store.isEditing(), true)
    store.commitEdit(); await H.flush()
    assert.ok(!H.backends[A].doc.views[0].cards.some(c => c.id === 'approvals')); assert.equal(M.R.store, store); assert.equal(H.notes.length, 0)
  })
}

const savedElsewhere = H => { rename(H); Object.assign(H.backends[A], { rev: 5, at: 50, doc: layout('OTHER') }) }

test('renamed and saved by another window: a clean copy takes the file\'s document without a notice', async () => {
  const H = await renamable()
  savedElsewhere(H); await M.pull(); await H.flush()
  assert.equal(name(), 'OTHER'); assert.equal(H.notes.length, 0); assert.equal(H.puts(A).length, 0)
})

test('renamed and saved by another window: an unsaved change is dropped with the notice', async () => {
  const H = await renamable()
  M.R.store.setPref('range', '7d'); savedElsewhere(H); await H.flush()
  assert.equal(name(), 'OTHER'); assert.equal(M.$doc.get().prefs.range, 'today'); assert.equal(H.backends[A].rev, 5)
  assert.deepEqual(H.notes.map(n => n.message), ['sync.conflict'])
})

// ---------- a copy of a named file meets a backend without `store` ----------
for (const [how, file] of [['empty', () => ({ plain: true, rev: 0, doc: null })], ['holding a document', () => ({ plain: true, rev: 4, at: 3, doc: layout('BRAVO') })]]) {
  test(`store: a copy of a named file meets a backend without "store", ${how}: nothing of the copy is sent`, async () => {
    const B0 = file(), was = JSON.stringify([B0.rev, B0.doc]), H = hermes({ at: STABLE, backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: B0 } })
    await H.flush()
    toWindowWork(); await H.flush()
    await M.pull(); await H.flush()
    noSecret(H, B)
    if (how === 'empty') assert.equal(name(), '')
    else { assert.equal(name(), 'BRAVO'); assert.equal(JSON.stringify([B0.rev, B0.doc]), was); assert.equal(H.puts(B).length, 0) }
  })
}

// ---------- a file is recognised by its save, not by its text ----------
const bare = () => M.createStore().persistable() // what every agent nobody changed holds
const file = (H, p) => JSON.stringify([H.backends[p].rev, H.backends[p].doc])
const notes = H => H.notes.map(n => n.message)
const fire = async H => { const t = [...H.timers].find(t => t.ms === 400); H.timers.delete(t); t.f(); await settle() } // the save timer, before any pull
const twins = (more = {}) => ({ [A]: { rev: 4, at: 1, doc: bare(), ...more }, [B]: { rev: 4, at: 2, doc: bare() } })

test('same text: a change typed over default\'s copy is not sent to work\'s file, which holds the same default layout', async () => {
  const H = hermes({ at: STABLE, backends: twins() })
  await H.flush()
  const was = file(H, B)
  M.R.store.setPref('name', 'TYPED-ON-DEFAULT') // the save has not fired
  toWindowWork(); await H.flush(); await M.pull(); await H.flush()
  assert.equal(file(H, B), was); assert.equal(name(), ''); assert.deepEqual(notes(H), ['sync.conflict'])
})

test('same text (seed 2834): a save still out at a reload is not taken over by another file that holds the same text', async () => {
  const backends = twins(), disk = new Map()
  let H = hermes({ at: STABLE, disk, backends })
  await H.flush()
  const was = JSON.stringify([backends[B].rev, backends[B].doc]), held = gate()
  backends[A].putGate = held.wait
  M.R.store.setPref('name', 'TYPED-ON-DEFAULT'); await fire(H)
  backends[A].putGate = null
  H = hermes({ disk, backends, at: { ...STABLE, gatewayProfile: 'work' } }) // reload, and the window is on work now
  await H.flush(); held.open(); await H.flush()
  assert.equal(file(H, B), was)
})

test('upgrade: the gateway restarts into this version between a pull and a save: refused once, then saved, no notice, the same store, Undo works', async () => {
  const H = hermes({ backends: { [A]: { plain: true, rev: 4, at: 1, doc: layout('ALPHA') } } })
  await H.flush()
  const store = M.R.store, n = H.puts(A).length
  H.backends[A].plain = false
  M.removeShortcut(store.get().shortcuts[0]); await H.flush()
  assert.deepEqual(labels(H.backends[A].doc), []); assert.deepEqual(notes(H), ['s.removed']); assert.equal(M.R.store, store)
  assert.equal(H.puts(A).length, n + 2)
  H.notes[0].action.onClick(); await H.flush()
  assert.deepEqual(labels(H.backends[A].doc), ['ALPHA']); assert.equal(H.timers.size, 0)
})

test('upgrade: and the requests move to another agent before the layout is asked for again: nothing reaches that file', async () => {
  const H = hermes({ at: STABLE, backends: twins({ plain: true }) })
  await H.flush()
  const was = file(H, B)
  H.backends[A].plain = false
  M.R.store.setPref('name', 'TYPED-ON-DEFAULT'); await fire(H)
  toWindowWork(); await H.flush(); await M.pull(); await H.flush()
  assert.equal(file(H, B), was); assert.equal(H.backends[A].doc.prefs.name, '', 'and default refused it')
})

test('no file yet (seed 5880): what is typed over a copy that knows none is accepted by one file at most', async () => {
  const held = gate(), H = hermes({ at: STABLE, disk: never(layout('SHARED')), backends: { [A]: { rev: 0, doc: null, getGate: held.wait }, [B]: { rev: 0, doc: null } } })
  await settle() // the first pull, for local::work (it reaches default's file), is out
  H.backends[A].getGate = null
  go({ owner: { connectionId: 'm2', profile: 'default' } }); await H.flush() // a chat of another machine takes the old copy, and work's place starts over
  held.open(); await settle() // that first answer arrives late: work's place is "on" and knows no file
  go({ owner: null }); await settle()
  M.R.store.setPref('name', 'TYPED'); await fire(H)
  toWindowWork(); await H.flush()
  assert.deepEqual([A, B].filter(p => JSON.stringify(H.backends[p].doc).includes('TYPED')), [B], 'default refused it: nothing had confirmed the copy')
})

test('older backend: a copy it confirmed writes nothing into another agent\'s newer one at the same rev', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { plain: true, rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 4, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  const was = file(H, B)
  M.R.store.setPref('range', '7d') // the save has not fired
  toWindowWork(); await H.flush()
  assert.equal(file(H, B), was); assert.equal(name(), 'BRAVO')
})

test('old copy (b2): its unsaved change is saved over a file whose document the plugin completes on load', async () => {
  const partial = layout('SHARED'); delete partial.prefs.name; delete partial.prefs.navLabel // from an older release, or edited by hand
  const base = M.createStore(partial).persistable(), mine = M.createStore(base); mine.setPref('range', '7d')
  const H = hermes({ disk: old(mine.persistable(), { clean: false, base: JSON.stringify(base) }), backends: { [A]: { rev: 4, at: 1, doc: partial } } })
  await H.flush()
  assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.deepEqual(notes(H), []); assert.equal(H.disk.has('doc'), false)
})

const ask = async H => { const t = [...H.timers].find(t => t.ms === 300); H.timers.delete(t); t.f(); await settle() } // the delayed pull after a move

// ---------- rev 0 alone does not mean that nothing confirmed a copy: the time of a save does ----------
test('rev 0, confirmed: after a merged save that is not shown, another agent\'s file does not take the confirmed text', async () => {
  const held = gate(), H = hermes({ at: STABLE, backends: { [A]: { plain: true, rev: 0, doc: null, putGate: held.wait }, [B]: { rev: 0, doc: null } } })
  await settle() // pulled: empty. The first save is due
  M.R.store.setPref('name', 'TYPED-ON-DEFAULT'); await fire(H) // sent, and held at the backend
  Object.assign(H.backends[A], { rev: 2, at: 50, doc: layout('OTHER') }) // another window saved meanwhile
  M.R.store.setPref('range', '7d') // and the user goes on, so the merged save is not shown
  H.backends[A].putGate = null; held.open(); await settle()
  assert.equal(H.backends[A].doc.prefs.name, 'TYPED-ON-DEFAULT', 'default has confirmed the text')
  toWindowWork(); await H.flush(); await M.pull(); await H.flush()
  assert.doesNotMatch(JSON.stringify(H.backends[B].doc), /TYPED-ON-DEFAULT/)
})

test('rev 0, confirmed: an older empty backend sets rev 0, and a newer file does not take the text the first file confirmed', async () => {
  const H = hermes({ at: STABLE, backends: { [A]: { plain: true, rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { plain: true, rev: 0, doc: null } } })
  await H.flush() // ALPHA is confirmed by default
  toWindowWork(); await settle(); await ask(H) // work is older and empty: pulled, the save is due
  assert.equal(H.puts(B).length, 0)
  H.backends[B].plain = false // it restarts into this version before that save
  await H.flush()
  assert.doesNotMatch(JSON.stringify(H.backends[B].doc), /ALPHA/)
})

test('seed 2455: a save sent before the copy knew a file, answered by an older backend after it learned its own: nothing is confirmed', async () => {
  const held = gate(), H = hermes({ at: { stable: true, gatewayProfile: 'work', owner: null }, backends: { [A]: { rev: 0, doc: null }, [B]: { plain: true, rev: 0, doc: null, putGate: held.wait } } })
  await settle() // the chat of default reaches work's older backend, which names no file
  M.R.store.setPref('name', 'TYPED'); await fire(H) // out, without a name
  go({ gatewayProfile: 'default' }); await ask(H) // the copy learns its own file
  held.open(); await settle()
  assert.equal(H.copy(A).clean, false)
  await H.flush()
  assert.equal(H.backends[A].doc?.prefs.name, 'TYPED')
})

test('seed 161: a pull that waited for /health while the copy was replaced twice changes nothing', async () => {
  const held = gate(), H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 4, at: 2, doc: layout('BRAVO'), healthGate: held.wait } } })
  await H.flush()
  go({ route: B }); const late = M.pull(); await settle() // another file answers, and the question for its version waits
  H.backends[B].healthGate = null
  await M.pull(); await settle() // replaced once
  go({ route: null }); await M.pull(); await settle() // and back
  M.R.store.setPref('range', '7d')
  held.open(); await late
  assert.equal(M.$doc.get().prefs.range, '7d')
  await H.flush()
  assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.deepEqual(notes(H), [])
})

test('seed 70226: state.json is lost and our merged save, not shown, gets the rev our copy had: the other window\'s change stays', async () => {
  const H = hermes({ backends: { [A]: { rev: 3, at: 1, doc: layout('ALPHA') } } }), one = gate(), two = gate()
  await H.flush()
  H.backends[A].putGate = one.wait; M.R.store.setPref('range', '7d'); await fire(H) // sent, and held
  Object.assign(H.backends[A], { rev: 2, at: 50, doc: layout('OTHER'), putGate: two.wait }) // state.json lost, another window saved again
  one.open(); await settle() // conflict: the merged save is held
  M.R.store.setPref('startView', 'v-ops') // the user goes on, so the merged save is not shown
  H.backends[A].putGate = null; two.open(); await settle()
  assert.equal(H.backends[A].rev, 3, 'the rev the copy had')
  await M.pull(); await H.flush()
  for (const doc of [H.backends[A].doc, M.$doc.get()]) assert.deepEqual([doc.prefs.name, doc.prefs.range, doc.prefs.startView], ['OTHER', '7d', 'v-ops'])
})

// ---------- the time of our own saves is kept: a rename right after one is recognised ----------
const savedOnce = async (before = () => {}) => {
  const H = await renamable(), store = M.R.store
  before(H)
  M.R.store.setPref('range', '7d'); await H.flush()
  return { H, store }
}
const oneMore = async ({ H, store }, said = []) => {
  rename(H)
  M.R.store.setPref('navLabel', 'MORE'); await H.flush()
  assert.equal(H.backends[A].doc.prefs.navLabel, 'MORE'); assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.deepEqual(notes(H), said); assert.equal(M.R.store, store)
}
const elsewhere = H => Object.assign(H.backends[A], { rev: 5, at: 50, doc: layout('OTHER') }) // another window saved meanwhile

test('renamed after a plain save of our own, with one more change: saved, no notice', async () => { await oneMore(await savedOnce()) })

test('renamed after a merged save of our own: saved, no notice', async () => {
  const done = await savedOnce(elsewhere)
  assert.equal(name(), 'OTHER', 'merged and shown'); await oneMore(done)
})

test('renamed after a merged save that was not shown, because of a change made meanwhile: saved, no notice', async () => {
  const H = await renamable(), store = M.R.store, held = gate()
  elsewhere(H); H.backends[A].putGate = held.wait
  M.R.store.setPref('range', '7d'); await fire(H)
  M.R.store.setPref('startView', 'v-ops')
  H.backends[A].putGate = null; held.open(); await settle() // merged and saved; the change made meanwhile still waits
  assert.equal(H.backends[A].doc.prefs.name, 'OTHER'); assert.equal(name(), 'ALPHA')
  await oneMore({ H, store })
  assert.equal(H.backends[A].doc.prefs.startView, 'v-ops'); assert.equal(H.backends[A].doc.prefs.name, 'OTHER')
})

test('renamed after a conflict was adopted: the next change is saved, with no second notice', async () => {
  let n = 0
  const done = await savedOnce(H => Object.defineProperty(H.backends[A], 'putGate', { configurable: true, get: () => { // another window saves before each PUT
    if (++n > 2) return null
    Object.assign(H.backends[A], { rev: 4 + n, at: 50 + n, doc: layout(`OTHER${n}`) })
    return null
  } }))
  assert.equal(name(), 'OTHER2'); assert.deepEqual(notes(done.H), ['sync.conflict'])
  M.R.store.setPref('range', '7d'); await done.H.flush()
  await oneMore(done, ['sync.conflict'])
})

test('lost answer: a save that was accepted, then a rename: no notice, and the file\'s layout is on screen', async () => {
  const H = await renamable()
  H.backends[A].lose = true
  M.R.store.setPref('range', '7d'); await H.flush()
  assert.equal(H.backends[A].doc.prefs.range, '7d'); assert.match(M.$sync.get().error, /timeout/)
  rename(H); await M.pull(); await H.flush()
  assert.deepEqual(notes(H), []); assert.equal(M.$doc.get().prefs.range, '7d'); assert.equal(M.$sync.get().error, null)
})

// 0.6.1 did not note the time of its own saves.
for (const [how, doc] of [['the same layout', () => layout('SHARED')], ['a newer one', () => layout('NEWER')]]) {
  test(`old copy older than its file's last save, clean, the file holds ${how}: the file's layout, no notice`, async () => {
    const H = hermes({ disk: old(layout('SHARED')), backends: { [A]: { rev: 6, at: 9, doc: doc() } } })
    await H.flush()
    assert.equal(name(), H.backends[A].doc.prefs.name); assert.deepEqual(notes(H), []); assert.equal(H.puts(A).length, 0); assert.equal(H.disk.has('doc'), false)
  })
}

test('old copy older than its file\'s last save, with an unsaved change: dropped with the notice (the accepted cost)', async () => {
  const { base, disk } = unsaved()
  const H = hermes({ disk, backends: { [A]: { rev: 4, at: 9, doc: base } } })
  await H.flush()
  assert.equal(M.$doc.get().prefs.range, 'today'); assert.equal(H.puts(A).length, 0); assert.deepEqual(notes(H), ['sync.conflict']); assert.equal(H.disk.has('doc'), false)
})

// ---------- 13 ----------
test('backend text: the command names the agent, holds no invisible characters, and reads as before for the agent default', async () => {
  const was = {
    en: 'Ultimate Dashboard needs its backend. On the gateway machine, run hermes plugins enable ultimate-dashboard, then restart the gateway.',
    ar: 'يحتاج Ultimate Dashboard إلى واجهته الخلفية. على جهاز البوابة، شغّل hermes plugins enable ultimate-dashboard ثم أعد تشغيل البوابة.'
  }
  const off = () => ({ fail: '404 Not Found' }), H = hermes({ backends: { [A]: off(), [B]: off() } })
  await H.flush()
  const banner = () => { const p = all(draw(H.byId('page').render())).find(n => n.props.className === 'ht-banner'); return p.kids.at(-1).kids.join('') }
  const row = () => all(draw(M.General())).find(n => n.tag === 'ListRow' && n.props.title === 's.sync').props.description
  for (const [to, agent] of [[toA, 'hermes plugins'], [toB, 'hermes -p work plugins']]) {
    to(); await H.flush()
    for (const lang of ['en', 'ar']) {
      G.text = { 'st.backend': FLAT[lang]['st.backend'] }
      for (const [where, text] of [['banner', banner()], ['settings row', row()]]) {
        assert.doesNotMatch(text, /[\u2066-\u2069]/, `${where} ${lang}`) // a copied command would carry them, and a shell would not find it
        assert.equal(text, was[lang].replace('hermes plugins', agent), `${where} ${lang}`)
      }
    }
  }
  for (const lang of [FLAT, FLAT_REDESIGN]) for (const l of ['en', 'ar']) assert.match(lang[l]['st.backend'], /\{cmd\}/)
})

// ---------- 8, 13: one agent ----------
test('one agent: connectionId null, then "local", is not a switch', async () => {
  const H = hermes({ at: { connectionId: null, owner: null } })
  await H.flush()
  const store = M.R.store, n = H.calls.length, keys = [...H.disk.keys()]
  go({ connectionId: 'local' }); await H.flush()
  assert.equal(M.R.store, store); assert.equal(H.calls.length, n); assert.deepEqual([...H.disk.keys()], keys); assert.deepEqual(keys, ['doc:local::default']); assert.equal(G.reset.length, 0)
})

test('one agent: the same calls in the same order as before, from start to the first save', async () => {
  for (const [backend, want] of [[{ rev: 0, doc: null }, ['GET /state', 'GET /health', 'PUT /state 0']], [{ rev: 3, at: 1, doc: layout('MINE') }, ['GET /state', 'GET /health', 'PUT /state 3']]]) {
    const H = hermes({ at: { connectionId: null, owner: null }, backends: { [A]: backend } })
    await settle()
    go({ connectionId: 'local' }); go({ owner: { connectionId: 'local', profile: 'default' } })
    await H.flush()
    if (backend.rev === 3) { M.R.store.setPref('range', '7d'); await H.flush() }
    assert.deepEqual(H.calls.map(c => `${c.method} ${c.path}${c.body ? ' ' + c.body.base_rev : ''}`), want)
  }
})

// ---------- 9: the cards that read through ctx.rest ----------
const REST = [['skills-usage', d => d.useSkillsUsage()], ['machine', d => d.useMachine()], ['files', d => d.useFiles('7d')], ['workers', d => d.useWorkers('7d')], ['workers-usual', d => d.useWorkerHistory()], ['memory', d => d.useMemory()], ['spend', d => d.useSpend('7d')], ['activity', d => d.useActivity('7d')], ['live', d => d.useLive()], ['job-output', d => d.useJobOutput('j1')]]
const query = hook => { G.queries.length = 0; hook(M.data); return G.queries.at(-1) }

test('rest cards: the place is in the query key right after the name, and no call is made for a key whose place is not in front', async () => {
  const H = hermes({ at: { profile: 'a b', owner: { connectionId: 'm:1', profile: 'a b' } } })
  await H.flush()
  const here = 'm%3A1::a%20b'
  const made = REST.map(([kind, hook]) => {
    const q = query(hook)
    assert.deepEqual(q.queryKey.slice(0, 3), ['plugin:ud', kind, here], kind)
    return [kind, hook, q]
  })
  for (const [kind, , q] of made) { const n = H.calls.length; await q.queryFn(); assert.equal(H.calls.length, n + 1, `${kind}: in front, it calls`) }
  toB(); await H.flush()
  for (const [kind, hook, q] of made) {
    const n = H.calls.length
    await assert.rejects(async () => q.queryFn(), kind)
    assert.equal(H.calls.length, n, `${kind}: no call for another place`)
    const now = query(hook)
    assert.equal(now.queryKey[2], 'local::work', `${kind}: the hook follows`); await now.queryFn(); assert.equal(H.calls.at(-1).p, B)
  }
  const src = (await import('node:fs')).readFileSync(new URL('../src/ui/data.js', import.meta.url), 'utf8')
  assert.equal(src.match(/\brest\(key, /g)?.length, REST.length, 'every rest read is in this test')
  assert.equal(src.match(/\brestAt\(/g)?.length, 1, 'no other way to the backend'); assert.doesNotMatch(src, /\.rest\(/)
})

test('machine history: one line per machine and hostname, never the other machine\'s', async () => {
  const H = hermes()
  await H.flush()
  const poll = async () => { await query(d => d.useMachine()).queryFn() }
  await poll(); await poll()
  assert.deepEqual([...new Set(M.data.machineHistory().cpu.map(s => s[1]))], [11]) // earlier tests left samples of this machine too
  go({ owner: { connectionId: 'm2', profile: 'default' } }); await H.flush()
  assert.deepEqual(M.data.machineHistory().cpu, [], 'before the first answer of the other machine')
  await poll()
  assert.deepEqual(M.data.machineHistory().cpu.map(s => s[1]), [77], 'the same hostname on another machine starts its own')
  toA(); await H.flush()
  assert.deepEqual(M.data.machineHistory().cpu, [])
})

// ---------- 10: the window moves ----------
const usageRead = async () => {
  G.answers = { models: { data: { providers: [{ slug: 'x', authenticated: true }] }, dataUpdatedAt: Date.now() } }
  await query(d => d.useUsage()).queryFn()
}

test('window: a move to another machine or agent resets the queries and forgets questions and providers without data; a chat switch does not', async () => {
  const H = hermes()
  await H.flush()
  let cli = 0; G.host.request = async () => { cli++; return { code: 1 } }
  const ask = () => H.on['clarify.request']({ session_id: 's1', payload: { request_id: 'r', question: 'q' } })
  await usageRead(); await usageRead(); assert.equal(cli, 1, 'a provider without data is skipped')
  ask(); toB(); await H.flush()
  assert.equal(G.reset.length, 0); assert.ok(M.data.$clarify.get().s1, 'a chat switch keeps them')
  go({ gatewayProfile: '' }); assert.equal(G.reset.length, 0, 'empty counts as default')
  for (const [i, patch] of [{ connectionId: 'm2' }, { gatewayProfile: 'work' }].entries()) {
    ask(); go(patch); await H.flush()
    assert.deepEqual(G.reset.at(-1), ['plugin:ud']); assert.equal(G.reset.length, i + 1); assert.deepEqual(M.data.$clarify.get(), {})
    const n = cli; await usageRead(); assert.equal(cli, n + 1, 'asked again')
  }
})

test('window: a reload of the plugin forgets questions and providers without data', async () => {
  let H = hermes()
  await H.flush()
  let cli = 0
  G.host.request = async () => { cli++; return { code: 1 } }
  await usageRead(); H.on['clarify.request']({ session_id: 's1', payload: { request_id: 'r', question: 'q' } })
  H = hermes(); G.host.request = async () => { cli++; return { code: 1 } }
  await H.flush()
  assert.deepEqual(M.data.$clarify.get(), {})
  const n = cli; await usageRead(); assert.equal(cli, n + 1)
})

test('window: a machine name that becomes known is not a move; another known one is, also over a null in between', async () => {
  const H = hermes({ at: { connectionId: null, owner: null } })
  await H.flush()
  go({ connectionId: 'm2' }); await H.flush()
  assert.equal(G.reset.length, 0, 'null, then a value')
  go({ connectionId: null }); go({ connectionId: 'm2' }); await H.flush()
  assert.equal(G.reset.length, 0, 'the same machine again')
  go({ connectionId: null }); assert.equal(G.reset.length, 0)
  const n = H.calls.length
  go({ connectionId: 'm3' }); await H.flush()
  assert.deepEqual(G.reset, [['plugin:ud']]); assert.ok(H.calls.slice(n).some(c => c.path === '/state'))
})

// ---------- 11: edit sessions ----------
test('places: an edit session in A survives A -> B -> A, and B is not in edit mode', async () => {
  const H = hermes()
  await H.flush()
  M.R.store.beginEdit(); M.R.store.removeCard('approvals'); M.$dlg.set({ kind: 'gallery' })
  toB(); await H.flush()
  assert.equal(M.$editing.get(), false); assert.equal(M.R.store.isEditing(), false); assert.equal(M.$dlg.get(), null)
  assert.ok(M.R.store.activeView().cards.some(c => c.id === 'approvals'))
  M.R.store.beginEdit(); M.$dlg.set({ kind: 'gallery' })
  toA(); await H.flush()
  assert.equal(M.$dlg.get(), null, 'a switch closes the dialog, also between two edit sessions')
  assert.equal(M.$editing.get(), true); assert.equal(M.R.store.isEditing(), true)
  assert.ok(!M.R.store.activeView().cards.some(c => c.id === 'approvals'))
  M.R.store.cancelEdit()
  assert.ok(M.R.store.activeView().cards.some(c => c.id === 'approvals'), 'Cancel goes back to A\'s layout before the edit')
})

// ---------- 8: pages ----------
test('places: the page, the side panel and the settings pages are mounted anew for another place', async () => {
  const H = hermes()
  await H.flush()
  let panel; G.host.openWorkspace = (id, o) => { panel = o; return () => {} }
  const beside = () => all(draw(H.byId('page').render())).find(n => n.props['aria-label'] === FLAT.en['act.beside'])
  const settings = H.byId('settings'), renders = [H.byId('page'), settings, ...settings.children].map(x => x.render)
  const keys = () => renders.map(render => { const el = render(); return el.key ?? el.type(el.props)?.key })
  const first = keys()
  assert.ok(first.every(k => k === A), first.join())
  toB(); await H.flush()
  assert.ok(keys().every(k => k === B), keys().join())
  beside()?.props.onClick()
  if (panel) { const el = panel.render(); assert.equal(el.key ?? el.type(el.props)?.key, B, 'side panel') }
  toA(); await H.flush()
  assert.deepEqual(keys(), first)
})

// ---------- 12: Undo ----------
test('places: an Undo after a switch acts on the layout it came from', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA', s => s.saveTemplate('ALPHA-TEMPLATE')) }, [B]: { rev: 2, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  M.removeShortcut(M.R.store.get().shortcuts[0])
  const trash = all(draw(M.LayoutsPage())).find(n => n.tag === 'Button' && n.props['aria-label']?.endsWith(': ALPHA-TEMPLATE') && n.props['aria-label'].startsWith('act.delete'))
  trash.props.onClick()
  await H.flush()
  assert.deepEqual([H.backends[A].doc.shortcuts.length, H.backends[A].doc.templates.length], [0, 0])
  toB(); await H.flush()
  const b = JSON.stringify(M.$doc.get())
  assert.equal(H.notes.length, 2)
  for (const note of H.notes) note.action.onClick()
  await H.flush()
  assert.equal(JSON.stringify(M.$doc.get()), b, 'B is untouched'); assert.doesNotMatch(JSON.stringify(H.puts(B)), /ALPHA/)
  assert.deepEqual(labels(H.copy(A).doc), ['ALPHA']); assert.equal(H.copy(A).doc.templates[0].name, 'ALPHA-TEMPLATE')
  toA(); await H.flush()
  assert.deepEqual(labels(H.backends[A].doc), ['ALPHA']); assert.equal(H.backends[A].doc.templates.length, 1)
})

// ---------- a new place and Quick launch's first shortcuts ----------
test('places: the default shortcuts are not seeded before a new place\'s backend has answered: its own stay', async () => {
  const H = hermes({ backends: { [A]: { rev: 4, at: 1, doc: layout('ALPHA') }, [B]: { rev: 2, at: 2, doc: layout('BRAVO') } } })
  await H.flush()
  const skills = [{ name: 'summarize', provenance: 'bundled' }]
  G.answers = { skills: { data: skills } }
  const held = gate(); H.backends[B].getGate = held.wait
  toB()
  mount(() => all(draw(H.byId('page').render()))) // the page is mounted anew at once, and the skills list is still cached
  held.open(); await H.flush()
  mount(() => all(draw(H.byId('page').render()))); await H.flush()
  assert.deepEqual(labels(H.backends[B].doc), ['BRAVO']); assert.deepEqual(labels(M.$doc.get()), ['BRAVO'])

  const C = 'local::new', holdC = gate(); H.backends[C] = { rev: 0, doc: null, getGate: holdC.wait }
  go({ profile: 'new', owner: { connectionId: 'local', profile: 'new' } })
  mount(() => all(draw(H.byId('page').render())))
  assert.equal(M.$doc.get().shortcutsSeeded, false, 'waits for the answer')
  holdC.open(); await H.flush()
  mount(() => all(draw(H.byId('page').render()))); await H.flush()
  assert.deepEqual(H.backends[C].doc.shortcuts.map(s => s.skill), ['summarize'], 'an empty backend gets them after it')
})
