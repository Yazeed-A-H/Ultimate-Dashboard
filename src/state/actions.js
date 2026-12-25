// Which action a row offers, as { kind, method, params } or null (no DOM, no SDK). Only src/ui/actions.jsx sends it, after a click and a confirm.
import { isInternalJob, isOff } from './format.js'

// Pause / Resume. A job that ended (completed) or cannot be scheduled (error) has nothing to pause. cron.manage takes the job id in `name`.
export function cronAction(j) {
  if (!j?.job_id || j.job_id === 'unknown' || isInternalJob(j) || j.state === 'completed' || j.state === 'error') return null
  const kind = isOff(j) ? 'resume' : 'pause'
  return { kind, method: 'cron.manage', params: { action: kind, name: j.job_id } }
}

// The gateway does not have the method (JSON-RPC -32601). The words are the fallback for a host that passes the text on without the code.
export const isUnknownMethod = e => e?.code === -32601 || /^unknown method\b/i.test(String(e?.message || ''))

// Stop a chat: only while its turn runs. 'starting' is a message still in the queue (an interrupt would stop nothing), 'waiting' has its own
// buttons on the approvals card. `own`: the ids of the chat this window has open, whose composer has Hermes' own Stop; an older gateway's
// `id` is the live id, so the stored one (session_key) counts too.
export function sessionAction(s, own = []) {
  if (!s?.id || !['working', 'streaming'].includes(s.status) || [s.id, s.session_key].some(x => x && own.includes(x))) return null
  return { kind: 'stopChat', method: 'session.interrupt', params: { session_id: s.id } }
}

// Stop a Worker. `active`: every delegation.status row. Hermes looks the Worker up under the chat at the top, so a Worker started by another
// Worker walks up its parents to that chat; a parent that is not listed means the chat is unknown.
export function workerAction(w, active) {
  if (!w?.subagent_id || w.status !== 'running') return null
  let top = w
  for (let i = 0; top?.parent_id; i++) top = i < 20 ? active.find(a => a.subagent_id === top.parent_id) : null
  return top?.owner_agent_session_id ? { kind: 'stopWorker', method: 'subagent.interrupt', params: { session_id: top.owner_agent_session_id, subagent_id: w.subagent_id } } : null
}

// The delegation.status row of a Live tasks lane (its key is `<batch>:<task number>`). Hermes 0.23 sends no task number: there the goal decides
// (the lane has its first 500 characters), and two Workers with the same goal match neither.
export function laneWorker(lane, active) {
  const batch = active.filter(a => a.delegation_id && a.delegation_id === lane.key.slice(0, lane.key.lastIndexOf(':')))
  const hit = batch.filter(a => (Number.isInteger(a.task_index) ? a.task_index === lane.index : !!lane.title && String(a.goal || '').slice(0, 500) === lane.title))
  return hit.length === 1 ? hit[0] : undefined
}

// session.interrupt takes `hold_queue` from Hermes 1.0 on; an older gateway refuses the whole request because of it.
export const holdsQueue = version => +(/^v?(\d+)\./.exec(version || '')?.[1] ?? 0) >= 1
