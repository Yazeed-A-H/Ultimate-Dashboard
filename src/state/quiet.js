// "Show only when needed": when each card has nothing to report. Pure. true = nothing to report, false = draw it, 'wait' = not known yet.
import { burn } from './burn.js'
import { cronSt, isDelivery, isFailed, isOff, sortWindows, WARN } from './format.js'
import { gatewayProblem, isPast, jobProblem } from './health.js'
import { liveView } from './live.js'
import { memHigh } from './memory.js'
import { mcpState, platformState } from './services.js'
import { spareOf } from './spare.js'

// A card that reads several things: one "draw it" wins, then "not known yet".
export const all = (...answers) => (answers.includes(false) ? false : answers.includes('wait') ? 'wait' : true)

// One query (react-query shape). A problem is never hidden: an error (also a failed refetch over old data), "not available", the backend
// off and no data without loading all answer false. `quiet(data)` is the card's own rule.
export function ask(q, quiet = () => true, off = false) {
  if (off || q.error) return false
  if (q.data === undefined) return q.isLoading || (q.isPending && q.fetchStatus === 'fetching') ? 'wait' : false
  if (q.data?.available === false || !quiet(q.data)) return false
  return q.isPlaceholderData ? 'wait' : true // the last key's data says nothing about this one
}

export const approvalsQuiet = rows => !rows.length

// Hermes also turns a finished one-time job off: that one is not paused, it shows how it ended.
export const isPaused = j => isOff(j) && j.state !== 'completed'
const deliveryFailed = (j, now = Date.now()) => !isPaused(j) && !isPast(j, now) && ((isDelivery(j.last_status) && isFailed(j.last_status)) || !!(j.last_delivery_error || j.last_fire_error))
export const cronQuiet = (jobs, now = Date.now()) => !jobs.some(j => jobProblem(j, now) || deliveryFailed(j, now))

// `compact` (size M) prints a pace line for the session window only.
const paceLimit = (u, compact, now) => !u.staleAt && (compact ? sortWindows(u.windows || []).slice(0, 1).filter(w => /session/i.test(w.label)) : u.windows || []).some(w => burn(w, now)?.state === 'limit')
// No rows means no reading (a failed `hermes usage` run leaves none): unknown is not clear.
export const usageQuiet = (rows, warn = WARN.def, compact = false, now = Date.now()) => rows.length > 0 && !rows.some(u => (u.windows || []).some(w => w.used_percent >= warn) || paceLimit(u, compact, now))

// As for usage: no rows means no reading.
export const spareQuiet = (rows, now = Date.now()) => rows.length > 0 && !rows.some(u => spareOf(u, now))

export const gatewayQuiet = s => !gatewayProblem(s) && !Object.values(s.gateway_platforms || {}).some(v => platformState(v) === 'attention')
export const mcpQuiet = servers => !servers.some(s => ['failed', 'auth'].includes(mcpState(s)))

// High load: any of CPU, memory or disk at or over its own threshold (default 90).
export const machineHigh = (m, o) => m.cpu_percent >= (o.warnCpu ?? WARN.def) || m.memory.percent >= (o.warnMem ?? WARN.def) || m.disk.percent >= (o.warnDisk ?? WARN.def)
export const machineQuiet = (m, o) => !machineHigh(m, o)

export const workersQuiet = d => !d.active?.length

// "Failed" is any status but ok (interrupted or blocked did not finish either), or a delivery that failed. `answer`: the text the card shows.
export const jobResultQuiet = (job, d, answer) => !(cronSt(job) && cronSt(job) !== 'ok') && !deliveryFailed(job) && !(d.runs && d.latest && (answer || d.latest.truncated))

export const memoryQuiet = d => memHigh(d.files) < WARN.def
export const inboxQuiet = d => !(d.unread > 0 || d.items.some(i => i.unread))
export const liveQuiet = (live, active) => !liveView(live, active).sections.length
