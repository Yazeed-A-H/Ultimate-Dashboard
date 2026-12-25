// Buttons that change something in Hermes: pause / resume a scheduled job, stop a running chat or Worker. Every one asks first; the
// confirm sends one request, and nothing else in this file sends anything. Which row offers what: src/state/actions.js.
import { atom, Button, host, useQueryClient, useValue } from '@hermes/plugin-sdk'
import { useRef, useState } from 'react'
import { cronAction, holdsQueue, isUnknownMethod, laneWorker, sessionAction, workerAction } from '../state/actions.js'
import { qk, useDelegation } from './data.js'
import { errText } from './host-compat.js'
import { Icon } from './icon.jsx'
import { Confirm, visible } from './parts.jsx'
import { R, useT } from './runtime.js'

// Hermes' own default for these calls. Not the approvals' five minutes: a pause that hangs must give the button back.
const TIMEOUT_MS = 30e3
// A confirm this soon after the click is the second half of a double click, not an answer (as on the approvals card).
const SETTLE_MS = 600
// Hermes can still list a Worker or a turn just after it accepted the Stop, and for a chat this window has not open no event follows: read once more.
const LATE_MS = 2000
// Methods this gateway answered "unknown method" for: their buttons are gone until the plugin loads again. All three exist in 0.23.0, so this is for a gateway that drops one.
const $missing = atom([])

// `reload`: the queries whose rows show the result.
const KINDS = {
  pause: { icon: 'debug-pause', label: 'do.pause', aria: 'do.pauseL', title: 'do.pauseQ', text: 'do.pauseD', done: 'do.paused', reload: ['cron'] },
  resume: { icon: 'play', label: 'do.resume', aria: 'do.resumeL', title: 'do.resumeQ', text: 'do.resumeD', done: 'do.resumed', reload: ['cron'] },
  stopChat: { icon: 'debug-stop', label: 'do.stop', aria: 'do.stopL', title: 'do.stopQ', text: 'do.stopD', done: 'do.stopped', reload: ['active', 'sessions', 'live', 'delegation'], destructive: true },
  stopWorker: { icon: 'debug-stop', label: 'do.stop', aria: 'do.stopL', title: 'do.stopWkQ', text: 'do.stopWkD', done: 'do.stopped', reload: ['delegation', 'workers', 'live'], destructive: true }
}

// Hermes' version from a card that already read it, else one read of the status; a slow answer must not hold back a Stop.
const version = async qc => (qc.getQueryData(qk('status')) ?? await Promise.race([host.status().catch(() => null), new Promise(res => R.ctx.setTimeout(() => res(null), 2000))]))?.version

// One request. Answers the toast as [kind, key]; throws when Hermes refused.
async function send(a, qc) {
  // Like Hermes' own Stop button: the messages waiting behind this turn stay in the queue instead of starting the chat again at once.
  const hold = a.kind === 'stopChat' && holdsQueue(await version(qc))
  const r = await host.request(a.method, hold ? { ...a.params, hold_queue: true } : a.params, TIMEOUT_MS)
  if (a.method === 'cron.manage' && (r?.error || r?.success === false)) throw new Error(r.error || 'cron.manage') // a refusal arrives inside a normal answer
  if (a.kind === 'stopWorker' && !r?.found) return ['warning', 'do.gone']
  return ['success', hold ? 'do.held' : KINDS[a.kind].done]
}

function ActionButton({ action, name }) {
  const t = useT(), qc = useQueryClient(), going = useRef(false), missing = useValue($missing)
  const [busy, setBusy] = useState(false), [asked, setAsked] = useState(null) // asked: the action and the name as they were on the click, so a refresh cannot swap either under the dialog
  const k = KINDS[action.kind], q = KINDS[asked?.kind] || k, live = { name: visible(name).slice(0, 80) }, vars = asked?.vars || live
  const run = async () => {
    if (!asked || going.current || Date.now() - asked.at < SETTLE_MS) return
    going.current = true; setBusy(true); setAsked(null)
    try {
      const [kind, key] = await send(asked, qc)
      host.notify({ kind, message: t(key, vars) })
    } catch (e) {
      if (isUnknownMethod(e)) { $missing.set([...$missing.get(), asked.method]); host.notify({ kind: 'warning', message: t('do.unknown') }) }
      else host.notify({ kind: 'error', message: t('do.failed', { ...vars, err: errText(e).slice(0, 160) }) })
    } finally {
      const reread = () => Promise.all(q.reload.map(x => qc.invalidateQueries({ queryKey: qk(x) })))
      await reread()
      if (q.destructive) R.ctx.setTimeout(reread, LATE_MS)
      going.current = false; setBusy(false)
    }
  }
  if (missing.includes(action.method)) return null
  // aria-disabled, not disabled: the closing dialog gives the focus back to this button.
  return <>
    <Button type="button" size="xs" variant="ghost" className="ht-act ht-off" aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-label={t(k.aria, live)} onClick={() => { if (!going.current) setAsked({ ...action, vars: live, at: Date.now() }) }}><Icon name={k.icon} /><span>{t(k.label)}</span></Button>
    <Confirm open={!!asked} onClose={() => setAsked(null)} onConfirm={run} title={t(q.title, vars)} description={t(q.text)} confirmLabel={t(q.label)} cancelLabel={t('act.cancel')} focusCancel variant={q.destructive ? 'destructive' : 'default'} />
  </>
}

// A row without an action draws nothing, and an open question goes away with it (the row changed meanwhile).
export function CronAction({ j }) {
  const a = cronAction(j)
  return a ? <ActionButton action={a} name={j.name || j.job_id} /> : null
}

const NONE = atom(null)
export function StopChat({ s, name }) {
  const own = [useValue(host.state?.activeSessionId || NONE), useValue(host.state?.focusedSessionId || NONE), useValue(host.state?.focusedStoredSessionId || NONE)]
  const a = sessionAction(s, own)
  return a ? <ActionButton action={a} name={name} /> : null
}

export function StopWorker({ w, active }) {
  const a = workerAction(w, active)
  return a ? <ActionButton key={w.subagent_id} action={a} name={w.goal || w.subagent_id} /> : null
}

// A Live tasks lane carries no Worker id, so its row in delegation.status is looked up. Drawn for running lanes only: with nothing running nothing is polled.
export function StopLane({ lane }) {
  const active = useDelegation().data?.active || []
  return <StopWorker w={laneWorker(lane, active)} active={active} />
}
