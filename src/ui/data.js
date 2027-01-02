// Data doors per card. All through the SDK's one query client, keyed under ctx.source so
// dispose can drop them. No sample data anywhere: a failed door is an error/unavailable state.
import { atom, host, useQuery, useValue } from '@hermes/plugin-sdk'
import { $at, $sync, R, restAt, useDoc } from './runtime.js'
import { cliJson, gatherApprovals, gatherUsage, isOverdue } from '../state/format.js'
import { inboxList } from '../state/inbox.js'
import { projectList } from '../state/projects.js'
import { orUnavailable } from '../state/rpc.js'
import { pushSample, restoreHistory } from '../state/spark.js'
import { gatherPlan } from '../state/usage.js'
import { atLeast, logFile, logLevel, parseLogs } from '../state/logs.js'

const MS = { '15s': 15e3, '30s': 30e3, '1m': 60e3, '5m': 300e3, manual: false }
export const useRefresh = () => MS[useDoc()?.prefs.refresh] ?? 60e3
export const qk = (...k) => [R.ctx.source, ...k]
// For a read through ctx.rest, which reaches the agent in front: the key names that place right after the name.
const restKey = (name, ...more) => qk(name, $at.get(), ...more)
const rpc = (m, p = {}, t) => host.request(m, p, t)
const minMs = (ms, floor) => (ms === false ? false : Math.max(ms, floor))
// Every query sets `retry` itself, because the host default differs (0.23: three retries; 1.1: one). `once` is for cheap reads
// a card cannot draw without: one more try, but not after a timeout (it burns the same wait again) or a 4xx answer (it stays the same).
export const once = (n, e) => n < 1 && !/timed out|(^|\s)4\d\d:/i.test(String(e?.message || e))

// Even on "Only when I press Refresh" the list is read every minute: approvals depend on it (a missed one blocks an agent).
export function useActive() {
  const every = useRefresh()
  return useQuery({ queryKey: qk('active'), queryFn: async () => (await rpc('session.active_list')).sessions || [], refetchInterval: every === false ? 60e3 : minMs(every, 15e3), retry: once }) // approvals wait for it: a blip must not hide them until the next poll
}

// Clarify questions arrive as events only (no pending RPC). Kept per session until that session
// stops waiting; a waiting session without a pending command still shows as a question row.
export const $clarify = atom({})

// Oldest first, ties by ids, so rows never swap places between refreshes (a click lands on the row you saw).
const when = v => (typeof v === 'number' ? v : Date.parse(v) || 0)
const oldestFirst = (a, b) => when(a.created_at ?? a.session.last_active) - when(b.created_at ?? b.session.last_active) || a.session.id.localeCompare(b.session.id) || String(a.request_id).localeCompare(String(b.request_id))

// Approvals keep polling even with "Only when I press Refresh" on, on purpose: a missed approval blocks an agent
// (documented in the settings text). Only sessions that are not idle can have a pending command, so only those are
// asked; 15 s while one is waiting, else 60 s (the approval events refetch at once anyway).
export function useApprovals() {
  const active = useActive()
  const sessions = active.data || []
  const busy = sessions.filter(s => s.status && s.status !== 'idle').sort((a, b) => (b.status === 'waiting') - (a.status === 'waiting')).slice(0, 20) // waiting first: past 20 busy sessions the rest are not asked
  const q = useQuery({
    queryKey: qk('approvals', busy.map(s => s.id + (s.status === 'waiting' ? '!' : '')).join(',')), // a chat that starts to wait is asked again
    enabled: active.isSuccess,
    refetchInterval: sessions.some(s => s.status === 'waiting') ? 15e3 : 60e3,
    retry: 0, // the poll is the retry; the error state should show at once
    placeholderData: prev => prev, // the key follows the busy ids: keep the last list instead of the skeleton
    queryFn: () => gatherApprovals(busy, s => rpc('approval.pending', { session_id: s.id }))
  })
  const clar = useValue($clarify)
  const cmds = q.data || []
  const withCmd = new Set(cmds.map(a => a.session.id))
  const questions = sessions
    .filter(s => s.status === 'waiting' && !withCmd.has(s.id))
    .map(s => ({ kind: 'question', session: s, request_id: clar[s.id]?.request_id || s.id, question: clar[s.id]?.question || '' }))
  return { ...q, isLoading: active.isLoading || q.isLoading, error: active.error || q.error, data: q.data ? [...cmds, ...questions].sort(oldestFirst) : undefined, refetch: () => { active.refetch(); q.refetch() } }
}

export function useRecentSessions() {
  const every = useRefresh()
  // The canonical gateway (Webapp) lists only live sessions unless asked for stored ones; the classic gateway
  // (Desktop) rejects the unknown `scope` key, so it gets the plain call.
  const list = () => rpc('session.list', { limit: 60, scope: 'stored' }).catch(() => rpc('session.list', { limit: 60 }))
  return useQuery({ queryKey: qk('sessions'), queryFn: async () => (await list()).sessions || [], refetchInterval: every, retry: once }) // on "Manually" there is no next poll
}

export function useCron() {
  const every = useRefresh()
  // "Overdue" is decided here, once: the page can hold an old list for hours, and a later clock would call every job in it overdue.
  const list = async () => ((await rpc('cron.manage', { action: 'list', include_disabled: true })).jobs || []).map(j => (isOverdue(j, Date.now()) ? { ...j, overdue: true } : j))
  return useQuery({ queryKey: qk('cron'), queryFn: list, refetchInterval: minMs(every, 60e3), retry: once }) // on "Manually" there is no next poll
}

export function useMcp() {
  const every = useRefresh()
  return useQuery({ queryKey: qk('mcp'), queryFn: async () => (await rpc('mcp.servers.status', {})).servers || [], refetchInterval: minMs(every, 60e3), retry: 0 })
}

export function useStatus() {
  const every = useRefresh()
  return useQuery({ queryKey: qk('status'), queryFn: () => host.status(), refetchInterval: every, retry: once }) // Services and Health stand on it; one small read
}

export function useModels() {
  return useQuery({ queryKey: qk('models'), queryFn: () => rpc('model.options', {}), staleTime: 5 * 60e3, retry: once }) // no timer behind it, and it gates the Usage card
}

export function useSkillsUsage() {
  const every = useRefresh(), on = useBackendOn(), key = restKey('skills-usage')
  return useQuery({ queryKey: key, queryFn: () => rest(key, '/skills-usage'), refetchInterval: minMs(every, 5 * 60e3), retry: 0, enabled: on })
}

export function useSkills() {
  return useQuery({ queryKey: qk('skills'), queryFn: async () => { const s = await host.skills.list(); return Array.isArray(s) ? s : s?.skills || [] }, staleTime: 5 * 60e3, retry: once }) // no timer behind it
}

// Plan usage per authenticated provider: from model.options when Hermes has a reading there (state/usage.js), else via
// `hermes usage --provider <slug> --json`. `only`: the providers the card shows (its option); the rest are not asked.
// Providers with no data are skipped for 60 min (gatherUsage), two run at once, the last result stays on screen while the
// next one loads, and "Only when I press Refresh" sets no timer.
// shortcut: Hermes answers from its own cache (15 min old at most) and does not say when it read a fresh window, so the card says "Checked", not "Updated" (rows with `cached`); show the reading's age if Hermes ever sends it.
const noData = new Map()
// Held for the window, not per place: dropped when the window moves to another machine or agent, and on a reload of the plugin.
export const forgetWindow = () => { $clarify.set({}); noData.clear() }
const REREAD_MS = 5e3 // usage_pending: Hermes started its read with our question; look once more after this
export const USAGE_MS = 10 * 60e3 // plan usage is the slowest read a card stands on
export function useUsage(only) {
  const every = useRefresh()
  const models = useModels()
  const signedIn = d => (d?.providers || []).filter(p => p.authenticated && (!only || only.includes(p.slug)))
  const provs = signedIn(models.data), slugs = provs.map(p => p.slug)
  const names = Object.fromEntries(provs.map(p => [p.slug, p.name || p.slug]))
  // cancelRefetch: false joins a read already on its way (the Refresh button asks for both queries at once).
  const reread = async () => { const r = await models.refetch({ cancelRefetch: false }); if (r.error) throw r.error; return signedIn(r.data) }
  const q = useQuery({
    queryKey: qk('usage', slugs.join(',')),
    enabled: models.isSuccess,
    staleTime: USAGE_MS,
    refetchInterval: every === false ? false : USAGE_MS,
    retry: 0, // one `hermes usage` process per provider: never run the round twice (gatherUsage already skips a failing provider)
    placeholderData: prev => prev,
    queryFn: async () => gatherPlan(
      Date.now() - models.dataUpdatedAt < 60e3 ? provs : await reread(), // the answer that just opened the card is not asked for twice
      () => new Promise(r => R.ctx.setTimeout(r, REREAD_MS)).then(reread),
      cold => gatherUsage(cold, async slug => {
        const r = await rpc('cli.exec', { argv: ['usage', '--provider', slug, '--json'], timeout: 60 }, 70e3)
        const j = r.code !== 0 || r.blocked ? null : cliJson(r.output)
        return j && Array.isArray(j.windows) && j.windows.length ? { slug, name: names[slug], ...j } : null
      }, { skipped: noData }))
  })
  // The models list gates the usage fetch: if it fails the usage query stays idle, so surface that error.
  return { ...q, error: q.error || models.error, isLoading: models.isLoading || q.isLoading, refetch: () => { models.refetch(); return q.refetch() } }
}

// Health composes four queries and returns a query-shaped object for Q. Status and cron are required (data stays undefined
// until one has loaded, error only when both failed); MCP and usage are optional and never block the light.
export function useHealth() {
  const s = useStatus(), c = useCron(), m = useMcp(), u = useUsage()
  const qs = [s, c, m, u], times = qs.map(x => x.dataUpdatedAt).filter(Boolean)
  const ready = (s.data || c.data) !== undefined
  return {
    data: ready ? { status: s.data, cron: c.data, mcp: m.data, usage: u.data } : undefined,
    isLoading: s.isLoading || c.isLoading, isPending: !ready && (s.isPending || c.isPending), fetchStatus: s.fetchStatus,
    error: s.error && c.error, dataUpdatedAt: times.length ? Math.min(...times) : 0,
    refetch: () => Promise.all(qs.map(x => x.refetch()))
  }
}

export function useDelegation() {
  const every = useRefresh() // honours "Manually" like every other query except approvals
  return useQuery({ queryKey: qk('delegation'), queryFn: () => rpc('delegation.status', {}), refetchInterval: minMs(every, 15e3), retry: 0 }) // only the "Now" rows; the next poll is the retry
}

// Backend routes: {available:false, reason} is data, not an error; a 404 means no backend.
// The call is for the key's place: for a moment after a switch the card of the place before can still ask, and then nothing is sent.
const rest = (key, path) => restAt(key[2], path)
// Every hook of a backend route calls this, so its key follows the place too. Known-off backend: no point fetching (the card says how to enable it).
const useBackendOn = () => { useValue($at); return useValue($sync).backend !== 'off' }
// The last samples, kept across reloads in ctx.storage: per device, never in the synced layout document. One write per new sample.
// shortcut: two open windows each keep their own line and the last writer is what a reload gets; merge them if that is ever noticed.
const HIST = 'machine-history'
let hist = { cpu: [], mem: [] }
const machineOf = place => place.split('::')[0]
export const machineHistory = () => (hist.host?.startsWith(machineOf($at.get()) + '::') ? hist : { cpu: [], mem: [] }) // never the line of another machine
function addSample(m, place) {
  const host = `${machineOf(place)}::${m.hostname || ''}`
  if (hist.host !== host) hist = restoreHistory(R.ctx.storage.get(HIST, null), host, m.at) // first answer after a load, or another machine
  const cpu = pushSample(hist.cpu, m.at, m.cpu_percent), mem = pushSample(hist.mem, m.at, m.memory?.percent)
  if (cpu === hist.cpu && mem === hist.mem) return
  hist = { host, cpu, mem }
  try { R.ctx.storage.set(HIST, hist) } catch { /* storage full: the line still works until the next reload */ }
}
export function useMachine() {
  const every = useRefresh(), on = useBackendOn(), key = restKey('machine')
  return useQuery({ queryKey: key, queryFn: async () => {
    const m = await rest(key, '/machine')
    if (m?.available) addSample(m, key[2])
    return m
  }, refetchInterval: minMs(every, 10e3), retry: 0, enabled: on })
}
export function useFiles(range) {
  const every = useRefresh(), on = useBackendOn(), key = restKey('files', range)
  return useQuery({ queryKey: key, queryFn: () => rest(key, `/files?days=${range === 'today' ? 'today' : parseInt(range, 10)}&limit=60`), refetchInterval: minMs(every, 60e3), retry: 0, enabled: on })
}
export function useWorkers(range) {
  const every = useRefresh(), on = useBackendOn(), key = restKey('workers', range)
  return useQuery({ queryKey: key, queryFn: () => rest(key, `/workers?days=${range === 'today' ? 'today' : parseInt(range, 10)}&limit=60`), refetchInterval: minMs(every, 60e3), retry: 0, enabled: on })
}
// The user's last 30 days of Workers: only the base for the "usual finish" estimate on the Live tasks card, so it is read slowly.
export function useWorkerHistory() {
  const every = useRefresh(), on = useBackendOn(), key = restKey('workers-usual')
  return useQuery({ queryKey: key, queryFn: () => rest(key, '/workers?days=30&limit=200'), refetchInterval: minMs(every, 300e3), retry: 0, enabled: on })
}
export function useMemory() {
  const every = useRefresh(), on = useBackendOn(), key = restKey('memory')
  return useQuery({ queryKey: key, queryFn: () => rest(key, '/memory'), refetchInterval: minMs(every, 60e3), retry: 0, enabled: on })
}
export function useSpend(range) {
  const every = useRefresh(), on = useBackendOn(), key = restKey('spend', range)
  return useQuery({ queryKey: key, queryFn: () => rest(key, `/spend?days=${range === 'today' ? 'today' : parseInt(range, 10)}`), refetchInterval: minMs(every, 60e3), retry: 0, enabled: on })
}
export function useActivity(range) {
  const every = useRefresh(), on = useBackendOn(), key = restKey('activity', range)
  return useQuery({ queryKey: key, queryFn: () => rest(key, `/activity?days=${range === 'today' ? 'today' : parseInt(range, 10)}&limit=10`), refetchInterval: minMs(every, 60e3), retry: 1, enabled: on })
}
// 5 s while the last answer says something runs (the lanes move), else the user's refresh, never faster than 15 s; Manually = no timer.
export function useLive() {
  const every = useRefresh(), on = useBackendOn(), key = restKey('live')
  return useQuery({ queryKey: key, queryFn: () => rest(key, '/live'), refetchInterval: q => (every === false ? false : q.state.data?.running === true ? 5e3 : minMs(every, 15e3)), retry: 0, enabled: on })
}
export function useJobOutput(id) {
  const every = useRefresh(), on = useBackendOn(), key = restKey('job-output', id)
  return useQuery({ queryKey: key, queryFn: () => rest(key, '/job-output?id=' + encodeURIComponent(id)), refetchInterval: minMs(every, 60e3), retry: 0, enabled: on && !!id })
}

// Log tail through the Desktop host (the app's own /api/logs). No plugin backend; older Hermes without host.logs -> unavailable.
export function useLogs(file, level, lines) {
  const every = useRefresh(), f = logFile(file), l = logLevel(level)
  return useQuery({
    queryKey: qk('logs', f, l, lines),
    queryFn: async () => (typeof host.logs !== 'function' ? { available: false } : atLeast(parseLogs((await host.logs({ file: f, lines, level: l === 'ALL' ? undefined : l }))?.lines), l)),
    refetchInterval: minMs(every, 10e3), retry: 0
  })
}

export const isNoBackend = err => /^404\b/.test(String(err?.message || ''))

// v06-cards
// Only what the card shows is kept in the query cache. inbox.list never marks anything read.
export function useInbox() {
  const every = useRefresh()
  return useQuery({ queryKey: qk('inbox'), queryFn: () => orUnavailable(rpc('inbox.list', { limit: 50 }).then(inboxList)), refetchInterval: minMs(every, 60e3), retry: once }) // on "Manually" there is no next poll
}
// Hermes builds the whole tree for this answer (up to 2000 chats and a look at each repository), so it is read slowly.
export function useProjects() {
  const every = useRefresh()
  return useQuery({ queryKey: qk('projects'), queryFn: () => orUnavailable(rpc('projects.tree', {}).then(projectList)), refetchInterval: minMs(every, 120e3), retry: once }) // on "Manually" there is no next poll
}
