// Plugin-wide runtime: the store, its persistence (ctx.storage now, backend sync after), and the
// translator. One instance per register(); everything here is torn down by ctx disposers.
// ctx.rest reaches the agent of the chat in front, on its machine: each such place has its own store, stored copy and sync
// state, and the atoms show the place in front. Hermes can name another agent than the one it reaches (hermes-agent#174578),
// so the backend names its file too (`store`), and a copy confirmed with one file is never sent to another.
import { atom, host, useI18n, usePluginI18n, useValue } from '@hermes/plugin-sdk'
import { useCallback, useEffect } from 'react'
import { fill } from '../state/format.js'
import { createStore, validate } from '../state/store.js'
import { saveWithRetry } from '../state/sync.js'
import { errText, usePortalShell } from './host-compat.js'

export const ID = 'ultimate-dashboard'
// mounts: dashboard page / settings pages on screen (the /state poll only runs then). relabel: registers the titles again if one changed (index.jsx).
export const R = { ctx: null, store: null, mounts: 0, relabel: null } // store: that of the place in front
export const $at = atom('local::default') // the place on screen, as placeNow writes it
export const $doc = atom(null)
export const $editing = atom(false)
export const $dlg = atom(null) // dashboard page dialog: { kind: 'gallery' | 'options' | 'view' | 'rename' | 'delete', id? }
// backend: 'unknown' | 'on' | 'off'
export const $sync = atom({ backend: 'unknown', version: null, error: null })

const KEY = 'doc' // a place's copy is at `doc:<place>`; the bare key is the one copy all agents shared before
const OLD = 'old' // `of` of a copy that came from that shared one: no file's until one answers with its text
const places = new Map() // place -> its store, stored copy and sync state
let front = null // the one on screen

// The machine and agent ctx.rest reaches now: the pair Hermes documents (desktop-plugin-sdk, `host.state.profile`).
export function placeNow() {
  const s = host.state, owner = s.focusedSessionOwner.get()
  return [owner?.connectionId || s.connectionId.get() || 'local', owner?.profile || s.profile.get() || 'default'].map(encodeURIComponent).join('::')
}

// The text about a missing backend, with the command for the agent it is shown for. Not through fill(): the invisible
// isolates it puts around a value are copied along with the command, and a shell then does not find it.
export function backendText(t) {
  const agent = decodeURIComponent($at.get().split('::')[1])
  return t('st.backend').replace('{cmd}', `hermes ${agent === 'default' ? '' : `-p ${agent} `}plugins enable ${ID}`)
}

const AWAY = new Error('another agent is in front')
const OTHER = new Error('another file answered')
// A call for `place`, made only while it is in front: checked right before it, because ctx.rest picks its target then.
export const restAt = async (place, path, opts) => {
  if (place !== placeNow()) throw AWAY
  return R.ctx.rest(path, { timeoutMs: 15000, ...opts })
}

// clean: the backend confirmed this doc at `rev`; a reopened window that was closed offline must not drop its change.
// base: the last confirmed doc, so that window still merges onto the other window's copy. upd: its updated_at.
// of: the file this copy was confirmed with.
function persistLocal(p) {
  const doc = p.store.persistable()
  p.borrowed = false
  try {
    const next = { rev: p.rev, doc, clean: JSON.stringify(doc) === p.lastSaved, base: p.lastSaved, upd: p.upd, ...(p.of ? { of: p.of } : {}) }
    if (JSON.stringify(R.ctx.storage.get(p.key, null)) !== JSON.stringify(next)) R.ctx.storage.set(p.key, next) // a poll that changes nothing writes nothing
    return true
  } catch { return false } // storage full: backend copy still saves
}

const setSync = (p, patch) => { p.sync = { ...p.sync, ...patch }; if (p === front) $sync.set(p.sync) }
function show() { R.store = front.store; $doc.set(R.store.get()); $editing.set(R.store.isEditing()) }

// The store of a place, from a stored copy, or the default layout without one.
function load(p, saved) {
  p.off?.()
  Object.assign(p, { rev: 0, upd: undefined, lastSaved: '', of: saved?.of, other: false }) // other: another file answered mid-edit
  if (saved && typeof saved.rev === 'number') { p.rev = saved.rev; p.upd = saved.upd }
  p.store = createStore(saved?.doc)
  if (saved?.clean !== false) p.lastSaved = JSON.stringify(p.store.persistable()) // fresh, or confirmed by the backend
  else if (typeof saved.base === 'string') p.lastSaved = saved.base // unconfirmed change: the merge base
  p.off = p.store.subscribe(() => {
    if (p === front) show()
    persistLocal(p)
    schedule(p)
  })
}

function open(id) {
  let p = places.get(id)
  if (p) return p
  const key = `${KEY}:${id}`, own = R.ctx.storage.get(key, null), old = own ? null : R.ctx.storage.get(KEY, null)
  // borrowed: shows the old shared copy and has stored nothing of its own
  p = { id, key, borrowed: !!old, sync: { backend: 'unknown', version: null, error: null }, saveTimer: null, saving: false, pending: false, lastPull: 0 }
  load(p, own || (old && { ...old, of: OLD }))
  places.set(id, p)
  return p
}

// The first answer ends the old shared copy: its key is removed, and a place that only showed it starts over with the default layout.
function claim() {
  if (R.ctx.storage.get(KEY, null)) R.ctx.storage.remove(KEY) // only when it is there: Hermes sends an event for every write
  for (const o of places.values()) if (o.borrowed) { o.borrowed = false; load(o, null); if (o === front) show() }
}

// Is the answering file the one this copy was confirmed with?
function isOwn(p, remote) {
  if (p.of === remote.store) return true // the same file, or neither side names one (as before)
  // Another name over the very save this copy was confirmed with: the machine was renamed (its hostname is part of the name), or the
  // copy names no file yet. By the time of the save: the text proves nothing, agents nobody changed all hold the same one.
  // shortcut: a profile made with --clone-all carries the same save until one of the two files is saved again.
  if (p.upd && remote.updated_at === p.upd) return true
  return (!p.of || p.of === OLD) && p.rev === 0 && !p.upd // no rev and no time of a save: nothing ever confirmed it
}

// Another file answers, holding `doc`: nothing of the copy goes there. The place starts over, with a fresh store an old Undo does not reach.
function drop(p, doc) {
  const mine = JSON.stringify(p.store.persistable()) // lost, unless confirmed, the default layout, or in the file that answered
  const lost = ![p.lastSaved, JSON.stringify(createStore().persistable()), JSON.stringify(doc)].includes(mine)
  p.saveTimer?.(); p.saveTimer = null; p.pending = false
  load(p, null)
  if (p !== front) return
  $dlg.set(null); show()
  if (lost) host.notify({ kind: 'warning', message: R.t('sync.conflict') })
}

async function pushNow(p) {
  // Not in front: the change stays in this place's copy, and the pull after the return saves it.
  if (p.sync.backend !== 'on' || p.id !== placeNow()) return
  if (p.other) { if (!p.store.isEditing()) ask(); return } // the copy is another file's: not sent, and after Done or Cancel asked again
  if (p.saving) { p.pending = true; return }
  const ctx = R.ctx, store = p.store, of = p.of, doc = store.persistable(), body = JSON.stringify(doc) // the copy being saved, and its file
  let refused = false, at // at: when the answering file was last saved
  if (body === p.lastSaved) { setSync(p, { error: null }); return } // back on the saved doc: a stale 'too large' goes
  // The backend refuses more than 256 KB (413); retrying on every pull would never succeed.
  if (new TextEncoder().encode(body).length > 262144) { setSync(p, { error: 'document too large (256 KB)' }); return }
  p.saving = true
  try {
    // On conflict, keep the server's value for every top-level section this window left alone since its last synced copy.
    // shortcut: a conflict while editing is parked as before, and the save after Done writes the whole doc.
    const base = p.lastSaved ? JSON.parse(p.lastSaved) : {}
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), obj = v => v && typeof v === 'object' && !Array.isArray(v)
    const mergeOnto = server => {
      if (!server) return doc
      if (p.store.isEditing()) return null
      const out = { ...server }
      for (const k of Object.keys(doc)) {
        if (same(doc[k], base[k])) continue
        if (k === 'prefs' && obj(doc[k]) && obj(server[k]) && obj(base[k])) { // prefs are independent keys: another window's pref survives
          out[k] = { ...server[k] }
          for (const q of Object.keys(doc[k])) if (base[k][q] !== undefined && !same(doc[k][q], base[k][q])) out[k][q] = doc[k][q] // a key the base lacks (older version) is not a change
        } else out[k] = doc[k]
      }
      const v = validate(out) // a per-key merge can break a cross-section rule (dangling startView, duplicate key): then save the whole local doc
      return v.ok ? v.doc : doc
    }
    const put = async b => {
      if (R.ctx !== ctx) throw AWAY // a disabled instance sends no second PUT: it would write its old copy over what the new one saved
      // The copy's file goes along, null while it knows none: a file of another name writes nothing and answers with its own.
      // A copy dropped while this save was out is gone: no retry with it, under any name. One that has learned another file's
      // name meanwhile takes nothing from this answer either.
      const a = await restAt(p.id, '/state', { method: 'PUT', body: { ...b, store: of ?? null } })
      if (p.store !== store || p.of !== of || a.store !== of) throw OTHER
      at = a.updated_at
      return a
    }
    const r = await saveWithRetry(put, p.rev, doc, mergeOnto)
    if (R.ctx !== ctx) return // disabled and re-enabled meanwhile: this answer belongs to the old instance
    if (r.ok) {
      // A merged doc is now the server's copy: show it here too, unless the user changed something meanwhile.
      // Then take rev -1, which no file has: the next save conflicts and merges only the new change instead of overwriting the other
      // window. Not the old rev: after a lost state.json the revs start again, and an old one can be the rev of this very save.
      if (!(r.merged && JSON.stringify(p.store.persistable()) === body && !p.store.isEditing() && adopt(p, r.rev, r.doc, at))) { p.rev = r.merged ? -1 : r.rev; p.lastSaved = body; p.upd = at; persistLocal(p) }
      setSync(p, { error: null })
    }
    // Mid-edit, keep the user's session and save again after Done/Cancel; the old rev stays so that save conflicts and merges.
    else if (r.conflict && p.store.isEditing()) p.pending = true
    // Behind another place the change stays unsaved: the pull after the return merges it, and no message shows over that place.
    else if (r.conflict && p === front) {
      if (adopt(p, r.rev, r.doc, at)) host.notify({ kind: 'warning', message: R.t('sync.conflict') })
      else setSync(p, { error: 'backend document rejected' })
    }
  } catch (e) {
    if (e === OTHER) refused = true
    else if (R.ctx === ctx && e !== AWAY) setSync(p, { error: errText(e).slice(0, 200) })
  } finally {
    if (R.ctx !== ctx) return
    p.saving = false
    // Not saved. Asked only now: pull() drops an answer when `saving` changed meanwhile.
    if (refused) { p.pending = false; if (p === front) ask() }
    else if (p.pending) { p.pending = false; if (!p.store.isEditing()) schedule(p) } // Done/Cancel notify the store, and that schedules the save
  }
}

function schedule(p) {
  if (p.saveTimer) p.saveTimer()
  p.saveTimer = R.ctx.setTimeout(() => { p.saveTimer = null; pushNow(p) }, 400)
}

function adopt(p, rev, doc, at) {
  const r = p.store.replace(doc)
  if (!r.ok) return false
  p.rev = rev; p.upd = at
  p.lastSaved = JSON.stringify(p.store.persistable())
  persistLocal(p)
  return true
}

// The backend copy wins whenever its rev differs, unless this window holds a change the backend never confirmed.
// The answer goes to the place that was in front when it was asked for, also if another one is by then.
export async function pull() {
  const p = front, ctx = R.ctx
  p.lastPull = Date.now()
  try {
    const r0 = p.rev, l0 = p.lastSaved, s0 = p.saving, o0 = p.of, st0 = p.store
    const remote = await restAt(p.id, '/state')
    if (R.ctx !== ctx) return
    const own = isOwn(p, remote)
    const health = p.sync.version && own ? null : await restAt(p.id, '/health').catch(() => null)
    if (R.ctx !== ctx) return
    setSync(p, { backend: 'on', version: health?.version ?? p.sync.version, error: null })
    if (p.store !== st0 || p.rev !== r0 || p.lastSaved !== l0 || p.saving !== s0 || p.of !== o0) return // a save finished or the copy was replaced meanwhile: this snapshot is older
    p.other = !own && p.store.isEditing() // nothing is dropped under the user's hands
    if (!p.other) {
      if (!own) drop(p, remote.doc) // and on as for a new place
      p.of = remote.store
    }
    // The first answer ends the old shared copy, also one that 0.6.1 wrote again after a step back. Storage full: the old key stays.
    if (persistLocal(p)) claim()
    if (p.other) return
    const rrev = remote.rev || 0, mine = JSON.stringify(p.store.persistable())
    // Another rev or updated_at is this gateway's truth (another window saved, a switched gateway, a restored state.json): adopt it.
    // The same rev and updated_at with other content, or an empty backend, gets this window's copy (last writer wins).
    if (remote.doc && JSON.stringify(remote.doc) === mine) { p.rev = rrev; p.lastSaved = mine; p.upd = remote.updated_at; persistLocal(p) } // the backend already has our copy
    // A save still out after drop() is the old copy's: it does not hold the answer back.
    else if (remote.doc && mine === p.lastSaved && (rrev !== p.rev || remote.updated_at !== p.upd)) { if (!p.store.isEditing() && !(own && (p.saving || p.saveTimer || p.pending)) && !adopt(p, rrev, remote.doc, remote.updated_at)) setSync(p, { error: 'backend document rejected' }) }
    else {
      // An unconfirmed local change keeps its base rev: the save conflicts and merges onto the server copy (an empty backend just takes ours).
      if (!remote.doc) { p.rev = rrev; p.lastSaved = '' }
      schedule(p)
    }
  } catch (e) {
    if (R.ctx !== ctx || e === AWAY) return
    const msg = String(e?.message || e)
    // 404: the route is not mounted (backend not installed/enabled); anything else is transient.
    setSync(p, { backend: /^404\b/.test(msg) ? 'off' : p.sync.backend, error: errText(e).slice(0, 200) })
  }
}

// Runs in the listener itself, so no timer can fire between Hermes moving ctx.rest and the layout following it.
function follow() {
  const id = placeNow()
  if (id === front.id) return
  front = open(id)
  R.store = front.store
  $dlg.set(null) // an open dialog belongs to the place before
  $at.set(id); $sync.set(front.sync); show()
  ask()
}

// Once, 300 ms after the last move, not once for every chat passed on the way; and Hermes names a new machine only after it has
// pointed its requests there.
let asking = null
export function ask() {
  asking?.()
  front.lastPull = Date.now() // the page mounted for this place does not ask a second time
  asking = R.ctx.setTimeout(() => { asking = null; pull() }, 300)
}

export function start(ctx) {
  R.ctx = ctx
  R.t = (k, v) => fill(ctx.i18n.t(k, v || {}), v)
  places.clear(); $dlg.set(null) // module state outlives disable -> enable
  front = open(placeNow())
  $at.set(front.id); $sync.set(front.sync); show()
  ctx.onDispose(() => places.forEach(p => p.off()))
  const s = host.state
  for (const a of [s.connectionId, s.profile, s.focusedSessionOwner]) ctx.onDispose(a.listen(follow))
  pull()
  ctx.setInterval(() => { if (!document.hidden && R.mounts > 0) pull() }, 30000)
  ctx.addEventListener(window, 'focus', () => { if (Date.now() - front.lastPull > 5000) pull() })
}

// Call from the dashboard page and the settings pages: while one is on screen the doc is pulled every 30 s, and once on mount.
// The titles Hermes holds follow a shell switch from here, because only a hook tells which shell it is.
export function useMounted() {
  const portal = usePortalShell()
  useEffect(() => { R.relabel?.() }, [portal])
  useEffect(() => { R.mounts++; if (Date.now() - front.lastPull > 5000) pull(); return () => { R.mounts-- } }, [])
}

// Translator: t(key, vars) -> string with {name} filled; falls back to the key's English.
export function useT() {
  const tr = usePluginI18n(ID)
  const { locale } = useI18n()
  return useCallback((key, vars) => fill(tr(key, vars || {}), vars), [tr, locale])
}

// Number/date locale: Hermes' language with Latin digits (matches the app's own figures).
export function useLocale() {
  const { locale } = useI18n()
  return String(locale || 'en').startsWith('ar') ? 'ar-u-nu-latn' : String(locale || 'en')
}
// The SDK knows each language's direction; the document attribute is the fallback (older hosts) and what the CSS follows.
export const isRtl = () => { const o = host.i18n?.languageOptions?.().find(l => l.id === document.documentElement.lang); return o ? !!o.rtl : document.documentElement.dir === 'rtl' }
// Radix menus read their direction from a DirectionProvider the host does not install: pass it, or they open and align as ltr in Arabic.
export const menuDir = () => (isRtl() ? 'rtl' : 'ltr')

export const useDoc = () => useValue($doc)
