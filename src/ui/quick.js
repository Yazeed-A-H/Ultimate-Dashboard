// Quick launch: the shortcut's text typed in a composer, never sent. Target 'new' (default):
// a new chat. With a model:
// session.create {model, provider} -> openSession -> setDraft. Without one, or if that fails:
// newChat -> setDraft('new') and a toast naming the model to pick by hand.
import { host } from '@hermes/plugin-sdk'
import { modelLabel, shortcutDraft, shortcutLabel, withExtra } from '../state/format.js'
import { R } from './runtime.js'

const sleep = ms => new Promise(res => R.ctx.setTimeout(res, ms))

// Since Hermes 1.1 newChat() resolves once the fresh chat is on screen (opening it clears toasts, so ours comes after),
// but that promise has no timeout: go on after 2 s, typeDraft checks the text by itself. A void answer (0.23) goes on at once.
// Answers false when Hermes refused to open a chat.
const NEW_CHAT_MS = 2000
async function openNewChat() {
  try { const p = host.newChat(); if (p?.then) await Promise.race([p, sleep(NEW_CHAT_MS)]); return true } catch { return false }
}

// The composer mounts a moment after navigation; setDraft answers false until then. A chat that is already
// on screen resets its composer a beat after newChat(), which would wipe a draft set at once, so the text
// must still be there after a short wait before it counts as typed.
async function typeDraft(address, text) {
  for (let i = 0; i < 30; i++) {
    if (await host.composer.setDraft(address, text)) {
      await sleep(300)
      if ((await host.composer.getDraft(address)) === text) { host.composer.focus(address); return true }
    } else await sleep(150)
  }
  return false
}

// Target 'current': the draft goes in front of whatever is typed in the chat that is open now
// (host.state.focusedStoredSessionId). On the dashboard page or Settings that chat is not on screen, so it is opened first.
// No chat open (a fresh draft): new chat plus a toast. Nothing is submitted.
async function launchCurrent(sc, extra) {
  const sid = host.state.focusedStoredSessionId.get(), draft = withExtra(shortcutDraft(sc), extra)
  if (!sid) { host.notify({ kind: 'info', message: R.t('ql.noChat') }); return launchNew(sc, extra) }
  const put = async () => ((await host.composer.getDraft(sid))?.trim() ? host.composer.insertText(sid, draft, { mode: 'prefix' }) : host.composer.setDraft(sid, draft))
  let ok = await put()
  if (!ok) {
    await host.openSession(sid)
    for (let i = 0; i < 30 && !ok; i++) { ok = await put(); if (!ok) await sleep(150) }
  }
  if (ok) host.composer.focus(sid); else host.notify({ kind: 'warning', message: R.t('ql.noComposer') })
  return { ok, bound: true, current: true }
}

// After one of the first 3 launches, say once that the text was typed, not sent (counted on this device).
function hintTyped() {
  try {
    const n = R.ctx.storage.get('launches', 0)
    if (n >= 3) return
    R.ctx.storage.set('launches', n + 1)
    host.notify({ kind: 'info', message: R.t('ql.typed') })
  } catch { /* storage full: no hint */ }
}

// Delete a shortcut or a big task, with Undo (the settings page and the Spare quota card).
export function removeShortcut(sc) {
  const store = R.store // the Undo can be clicked with another agent in front: it acts on the layout this came from
  const i = store.get().shortcuts.findIndex(x => x.id === sc.id)
  if (!store.deleteShortcut(sc.id)) return
  // The key may have been given to another shortcut meanwhile; then it comes back without it.
  const undo = () => { const id = store.addShortcut(sc) || store.addShortcut({ ...sc, key: '' }); if (id) store.moveShortcut(id, i) }
  host.notify({ kind: 'info', message: R.t('s.removed', { name: shortcutLabel(sc) }), durationMs: 8000, action: { label: R.t('act.undo'), onClick: undo } })
}

// A second click or key repeat while one launch runs (or within 500 ms after it) would open a second chat.
// The guard belongs to its ctx: after disable -> enable a launch that was cut off cannot block the new one.
let guard = null // { ctx, until }
export async function launch(sc, extra = '') {
  if (guard?.ctx === R.ctx && Date.now() < guard.until) return { ok: false, bound: false }
  const g = guard = { ctx: R.ctx, until: Infinity }
  try {
    // An older host without the composer API: a new chat and a toast, the user types the text.
    if (!host.composer) { await openNewChat(); host.notify({ kind: 'warning', message: R.t('ql.noComposerApi') }); return { ok: false, bound: false } }
    const r = await (sc.target === 'current' ? launchCurrent(sc, extra) : launchNew(sc, extra))
    if (r.ok) hintTyped()
    return r
  } catch {
    host.notify({ kind: 'warning', message: R.t('ql.noComposer') })
    return { ok: false, bound: false }
  } finally { g.until = Date.now() + 500 }
}

async function launchNew(sc, extra) {
  const prefs = R.store.get().prefs
  const m = sc.model ? { provider: sc.provider, model: sc.model } : prefs.defaultModel
  const draft = withExtra(shortcutDraft(sc), extra)
  if (m && m.model) {
    try {
      const r = await host.request('session.create', { model: m.model, ...(m.provider ? { provider: m.provider } : {}) })
      const id = r && (r.stored_session_id || r.session_id)
      if (!id) throw new Error('no session id')
      await host.openSession(id)
      if (await typeDraft(id, draft)) return { ok: true, bound: true }
    } catch { /* fall through to a plain new chat */ }
  }
  // A big task (Spare quota) has no such fallback: a plain chat takes the composer's last model, maybe on another, paid provider.
  if (sc.parked) { host.notify({ kind: 'warning', message: R.t('sq.failed', { model: modelLabel(sc.model) }) }); return { ok: false, bound: false } }
  const opened = await openNewChat()
  const ok = await typeDraft('new', draft)
  if (!opened && !ok) host.notify({ kind: 'warning', message: R.t('ql.noComposer') })
  if (m && m.model) host.notify({ kind: 'warning', message: R.t('ql.modelMissing', { model: modelLabel(m.model) }) })
  return { ok, bound: false }
}
