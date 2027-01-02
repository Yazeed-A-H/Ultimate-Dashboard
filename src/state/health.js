// One light + ranked problems from data the plugin already reads. Pure; every input is undefined when not loaded / not supported.
// Rows carry enum-derived `detail` only (never last_error, error_message or log text), so nothing secret can reach the UI.
import { PLATFORM_OK } from './services.js'
import { cronSt, isFailed, isInternalJob, isOff, platformName, scheduleRaw, WARN } from './format.js'

const KINDS = ['gateway', 'platform', 'cron', 'mcp', 'disk', 'usage'] // tie-break: what stops the agent reaching you first
const PLATFORM_DETAIL = ['fatal', 'retrying', 'paused']

// A one-shot with no next run can never turn green by itself: 7 days after its last run it is history (the Cron card still lists it).
// Recurring jobs never expire, not even without a next run (Hermes retries those); an unreadable time keeps the job counted.
export const isPast = (j, now) => /^once\b/i.test(scheduleRaw(j)) && !j.next_run_at && now - Date.parse(j.last_run_at) > 7 * 864e5

// A job counts when it is on, not internal, not history, and it did not run on time or its last run ended some other way than ok.
export const jobProblem = (j, now = Date.now()) => {
  if (isOff(j) || isInternalJob(j) || isPast(j, now)) return false
  const st = cronSt(j)
  return !!j.overdue || (!!st && st !== 'ok')
}

// A gateway that is stopped, or one that runs but does not respond.
export const gatewayProblem = s => (!s.gateway_running || s.gateway_state === 'startup_failed' ? 'down' : s.gateway_state === 'degraded' || s.gateway_heartbeat_stale_s != null ? 'stale' : null)

// `failed`: reads that ended in an error, also over old data. The status-bar button passes none.
export function evaluateHealth({ status, cron, mcp, usage, failed = [], now = Date.now() } = {}) {
  const items = [], add = (sev, kind, name, detail, fix = null) => items.push({ sev, kind, name, detail, fix })
  if (status) {
    const gateway = gatewayProblem(status)
    if (gateway === 'down') add(2, 'gateway', '', 'down', 'messaging')
    else {
      if (gateway) add(1, 'gateway', '', gateway, 'messaging')
      for (const [k, v] of Object.entries(status.gateway_platforms || {})) {
        const st = String(v?.state || '').toLowerCase()
        if (PLATFORM_OK.has(st)) continue
        add(st === 'fatal' || v?.needs_attention ? 2 : 1, 'platform', platformName(k, v), PLATFORM_DETAIL.includes(st) ? st : 'unknown', 'messaging')
      }
    }
    const p = status.disk?.pressure
    if (p === 'critical' || p === 'elevated') add(p === 'critical' ? 2 : 1, 'disk', '', p)
  }
  for (const j of cron || []) {
    if (!jobProblem(j, now)) continue
    const bad = isFailed(cronSt(j))
    add(bad ? 2 : 1, 'cron', j.name || j.job_id, bad ? 'failed' : j.overdue ? 'overdue' : 'other', 'cron')
  }
  for (const s of mcp || []) {
    // shortcut: local vs remote is judged by transport only (rows carry no URL), so a stopped loopback http server can show amber; upgrade if people report it.
    if (s.needs_auth) add(1, 'mcp', s.name, 'auth', 'capabilities')
    else if (s.status === 'failed' && s.transport !== 'stdio') add(1, 'mcp', s.name, 'failed', 'capabilities')
  }
  for (const u of usage || []) {
    const top = Math.max(0, ...(u.windows || []).map(w => w.used_percent).filter(Number.isFinite))
    if (top >= 100) add(2, 'usage', u.name || u.slug, 'full')
    else if (top >= WARN.def) add(1, 'usage', u.name || u.slug, 'near')
  }
  items.sort((a, b) => b.sev - a.sev || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || String(a.name).localeCompare(String(b.name)))
  // A required source that did not load, or a read that failed, is never green.
  const unchecked = [...new Set([...[['status', status], ['cron', cron]].filter(([, v]) => v === undefined).map(([k]) => k), ...failed])]
  return { level: items.length ? (items[0].sev === 2 ? 'bad' : 'warn') : unchecked.length ? 'unknown' : 'ok', items, unchecked }
}
