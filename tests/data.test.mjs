// data.js hooks with the Hermes SDK and React stubbed (same hook as runtime.test.mjs). useQuery just records its options.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const SDK = `
export const host = { state: { connectionId: { get: () => null }, profile: { get: () => 'default' }, focusedSessionOwner: { get: () => null } } }
export const atom = v => ({ get: () => v, set() {}, listen: () => () => {} })
export const useValue = a => a.get()
export const useQuery = o => globalThis.__useQuery(o)
export const useI18n = () => ({ locale: 'en' })
export const usePluginI18n = () => k => k`
const STUB = { '@hermes/plugin-sdk': SDK, react: 'export const useCallback = f => f; export const useEffect = () => {}' }
registerHooks({
  resolve: (spec, ctx, next) => (STUB[spec] ? { url: 'ht-stub:' + spec, shortCircuit: true } : next(spec, ctx)),
  load: (url, ctx, next) => (url.startsWith('ht-stub:') ? { format: 'module', shortCircuit: true, source: STUB[url.slice(8)] } : next(url, ctx))
})
const { R } = await import('../src/ui/runtime.js')
const { once, useApprovals } = await import('../src/ui/data.js')

test('approvals: with more than 20 busy sessions the waiting ones are asked first', () => {
  R.ctx = { source: 't' }
  const sessions = [...Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, status: 'running' })), { id: 'w1', status: 'waiting' }, { id: 'idle', status: 'idle' }]
  let asked
  globalThis.__useQuery = o => (o.queryKey[1] === 'active' ? { data: sessions, isSuccess: true } : ((asked = o.queryKey[2]), { data: undefined }))
  useApprovals()
  const ids = asked.split(',')
  assert.equal(ids.length, 20)
  assert.equal(ids[0], 'w1!')
  assert.ok(!ids.includes('idle'))
})

test('approvals: a chat that starts to wait is asked again, one that goes from starting to working is not', () => {
  R.ctx = { source: 't' }
  const key = status => {
    let asked
    globalThis.__useQuery = o => (o.queryKey[1] === 'active' ? { data: [{ id: 'a', status }], isSuccess: true } : ((asked = o.queryKey[2]), { data: undefined }))
    useApprovals()
    return asked
  }
  assert.notEqual(key('working'), key('waiting'))
  assert.equal(key('working'), key('starting'))
})

test('machine history survives a reload, in ctx.storage only, with at most one write per poll', async () => {
  const disk = new Map(), writes = [], sent = []
  let at = 1000, answer = () => ({ available: true, hostname: 'box', at: at += 10, cpu_percent: 5, memory: { percent: 50 } })
  R.ctx = { source: 't', rest: async (path, o) => { sent.push([path, o?.method]); return answer() }, storage: { get: (k, d) => (disk.has(k) ? JSON.parse(disk.get(k)) : d), set: (k, v) => { writes.push(k); disk.set(k, JSON.stringify(v)) } } }
  let poll
  globalThis.__useQuery = o => { poll = o.queryFn; return {} }
  const load = async n => { const m = await import('../src/ui/data.js?reload=' + n); m.useMachine(); return m } // a new module instance = a page reload
  const a = await load(1)
  assert.deepEqual(a.machineHistory(), { cpu: [], mem: [] })
  await poll(); await poll()
  assert.equal(writes.length, 2)
  const b = await load(2)
  await poll()
  assert.deepEqual(b.machineHistory().cpu, [[1010, 5], [1020, 5], [1030, 5]])
  assert.deepEqual(b.machineHistory().mem.map(s => s[1]), [50, 50, 50])
  assert.deepEqual([...disk.keys()], ['machine-history']) // not the synced `doc`
  assert.ok(sent.every(([p, method]) => p === '/machine' && !method)) // nothing is sent to the backend
  answer = () => ({ available: false, reason: 'x' })
  await poll()
  answer = () => ({ available: true, hostname: 'box', at, cpu_percent: 9, memory: { percent: 9 } }) // the same reading again
  await poll()
  assert.equal(writes.length, 3)
  // corrupt or full storage: the poll still answers and the line starts again
  disk.set('machine-history', '{"host":"box","cpu":7}')
  answer = () => ({ available: true, hostname: 'box', at: at += 10, cpu_percent: 5, memory: { percent: 50 } })
  R.ctx.storage.set = () => { throw new Error('QuotaExceededError') }
  const c = await load(3)
  assert.equal((await poll()).available, true)
  assert.equal(c.machineHistory().cpu.length, 1)
})

test('cron query: "overdue" is decided when the list is read, so an old list does not turn overdue later', async () => {
  const { useCron } = await import('../src/ui/data.js')
  const { evaluateHealth } = await import('../src/state/health.js')
  const { host } = await import('@hermes/plugin-sdk')
  R.ctx = { source: 't' }
  let query
  globalThis.__useQuery = o => ((query = o), {})
  useCron()
  const now = Date.now(), job = (job_id, minutes) => ({ job_id, enabled: true, schedule: 'every 5m', next_run_at: new Date(now - minutes * 60e3).toISOString() })
  host.request = async () => ({ jobs: [job('late', 20), job('due', 5)] })
  const list = await query.queryFn()
  assert.deepEqual(list.map(j => [j.job_id, j.overdue]), [['late', true], ['due', undefined]])
  const later = evaluateHealth({ status: { gateway_running: true }, cron: list, now: now + 5 * 36e5 })
  assert.deepEqual(later.items.map(i => [i.name, i.detail]), [['late', 'overdue']])
})

// v06-cards
const { host } = await import('@hermes/plugin-sdk')
const { useInbox, useProjects, useUsage } = await import('../src/ui/data.js')
const queryOf = hook => { let o; R.ctx = { source: 't' }; globalThis.__useQuery = x => ((o = x), {}); hook(); return o }

test('inbox query: asks only inbox.list, keeps only the card\'s fields, and an older gateway is "not available", not an error', async () => {
  const asked = [], { queryFn, queryKey } = queryOf(useInbox)
  assert.deepEqual(queryKey, ['t', 'inbox'])
  host.request = async (...a) => { asked.push(a.slice(0, 2)); return { items: [{ session_id: 's', job_name: 'J', delivered_at: 5, transcript: 'x' }], unread_count: 0 } }
  assert.deepEqual(await queryFn(), { items: [{ id: 's', name: 'J', at: 5, preview: '', unread: false, running: false }], unread: 0 })
  assert.deepEqual(asked, [['inbox.list', { limit: 50 }]])
  host.request = async () => { throw Object.assign(new Error('unknown method: inbox.list'), { code: -32601 }) }
  assert.deepEqual(await queryFn(), { available: false })
})

test('projects query: asks only projects.tree; paths and chat titles never enter the query cache', async () => {
  const asked = [], { queryFn, queryKey } = queryOf(useProjects)
  assert.deepEqual(queryKey, ['t', 'projects'])
  host.request = async m => { asked.push(m); return { projects: [{ id: 'p_1', label: 'Site', path: '/secret/dir', sessionCount: 1, lastActive: 5, previewSessions: [{ title: 'private' }], sessionIds: ['x'] }], active_id: 'p_1' } }
  const d = await queryFn()
  assert.deepEqual(asked, ['projects.tree'])
  assert.equal(d.items[0].label, 'Site')
  assert.doesNotMatch(JSON.stringify(d), /secret|private/)
})

// The Usage query against a stubbed models query: `rows` is what model.options said at `age` ms ago, `again` what a re-read says.
const usageRun = ({ rows, age = 0, again, error = null, only }) => {
  const cli = [], waits = []; let reads = 0, o
  const usage = p => ({ slug: p, name: p, authenticated: true, usage: { windows: [{ label: 'Session', used_percent: 5 }] } })
  const models = { data: { providers: rows(usage) }, dataUpdatedAt: Date.now() - age, isSuccess: true, refetch: async opts => { reads++; assert.deepEqual(opts, { cancelRefetch: false }); return { data: { providers: again?.(usage) }, error } } }
  globalThis.__useQuery = x => (x.queryKey[1] === 'models' ? models : ((o = x), {}))
  host.request = async (m, p) => { assert.equal(m, 'cli.exec'); cli.push(p.argv); return { code: 0, output: '{"title":"T","windows":[{"label":"Weekly","used_percent":9,"detail":"$1 of $2 remaining"}]}' } }
  R.ctx = { source: 't', setTimeout: (f, ms) => { waits.push(ms); f(); return () => {} } }
  useUsage(only)
  return o.queryFn().then(d => ({ d, cli, waits, reads, key: o.queryKey }))
}
const bare = (slug, more) => ({ slug, name: slug, authenticated: true, ...more })

test('usage: a provider with windows in model.options starts no process; one without keeps the `hermes usage` path and its detail', async () => {
  const r = await usageRun({ rows: u => [u('a'), bare('b'), { slug: 'out' }] })
  assert.deepEqual(r.cli, [['usage', '--provider', 'b', '--json']])
  assert.deepEqual([r.reads, r.waits], [0, []], 'the answer that opened the card is used, not asked again')
  assert.deepEqual(r.d.map(x => [x.slug, x.windows[0].label, x.windows[0].detail]), [['a', 'Session', undefined], ['b', 'Weekly', '$1 of $2 remaining']])
  assert.deepEqual(r.key, ['t', 'usage', 'a,b'])
})

test('usage: usage_pending waits once through ctx, re-reads once, and then starts no process', async () => {
  const r = await usageRun({ rows: () => [bare('a', { usage_pending: true })], again: u => [u('a')] })
  assert.deepEqual([r.waits, r.reads, r.cli], [[5000], 1, []])
  assert.equal(r.d[0].windows[0].used_percent, 5)
  const cold = await usageRun({ rows: () => [bare('z', { usage_pending: true })], again: () => [bare('z', { usage_pending: true })] })
  assert.deepEqual([cold.reads, cold.cli.length], [1, 1], 'still cold: this provider goes to the CLI, no second wait')
})

test('usage: a poll asks model.options again; if that fails the card says so instead of showing old numbers as new', async () => {
  const r = await usageRun({ rows: () => [bare('a')], age: 10 * 60e3, again: u => [u('a'), u('hidden')], only: ['a'] })
  assert.deepEqual([r.reads, r.cli, r.d.map(x => x.slug)], [1, [], ['a']])
  await assert.rejects(usageRun({ rows: u => [u('a')], age: 10 * 60e3, error: new Error('socket closed') }), /socket closed/)
})

test('every query sets its own retry; `once` tries again once, but not after a timeout or a 4xx answer', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/ui/data.js', import.meta.url), 'utf8')
  const calls = src.split(/\buseQuery\(\{/).slice(1)
  assert.ok(calls.length >= 18, `found ${calls.length}`)
  for (const c of calls) assert.match(c.split('\n}')[0], /\bretry: (0|1|once)\b/, c.slice(0, 60))
  assert.equal(once(0, new Error('socket closed')), true); assert.equal(once(1, new Error('socket closed')), false)
  for (const m of ['request timed out: cron.manage', '404: Not Found', "Error invoking remote method 'hermes:api': Error: 403: no"]) assert.equal(once(0, new Error(m)), false, m)
  assert.equal(once(0, new Error('502: Bad Gateway')), true)
})
