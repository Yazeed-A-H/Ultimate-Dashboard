// Ultimate Dashboard desktop plugin entry. Everything is registered through ctx so disable/unload
// removes it: contributions, settings pages, timers, listeners, the stylesheet and query cache.
import { KEYBINDS_AREA, PALETTE_AREA, queryClient, ROUTES_AREA, SIDEBAR_NAV_AREA, host } from '@hermes/plugin-sdk'
import { shortcutLabel } from '../state/format.js'
import { CSS } from './css.js'
import { $clarify, forgetWindow } from './data.js'
import { STATUS_AREA } from './host-compat.js'
import { BUNDLES, REDESIGN } from './i18n.js'
import { closePanel, onEditKeys, DashboardPage, Placed } from './page.jsx'
import { visible } from './parts.jsx'
import { launch } from './quick.js'
import { $doc, ask, ID, R, start } from './runtime.js'
import { General, LayoutsPage, PinnedPage, QuickLaunchPage } from './settings.jsx'
import { PATH, StatusChip } from './status.jsx'

// The same functions at every registration: Hermes mounts a settings page anew when its render function is another one, and the open page would lose its state.
const general = () => <Placed page={General} />, quickLaunch = () => <Placed page={QuickLaunchPage} />, pinned = () => <Placed page={PinnedPage} />, layouts = () => <Placed page={LayoutsPage} />

export default {
  id: ID,
  name: 'Ultimate Dashboard',
  description: 'A customizable dashboard: approvals, running sessions, scheduled jobs, usage, services, machine, files and Workers.',
  register(ctx) {
    ctx.i18n.register(BUNDLES, { redesign: REDESIGN }) // a host before 1.1 ignores the second argument

    const style = document.createElement('style')
    style.id = 'ultimate-dashboard-css'
    style.textContent = CSS
    document.head.append(style)
    ctx.onDispose(() => style.remove())
    ctx.onDispose(() => queryClient.removeQueries({ queryKey: [ctx.source] }))

    start(ctx)

    ctx.register({ id: 'page', area: ROUTES_AREA, data: { path: PATH }, render: () => <Placed page={DashboardPage} /> })

    // Sidebar row + palette command + settings pages carry strings fixed at registration, so they are re-registered when one of
    // them changed: another locale, a renamed row, or the redesign's own wording ("Pinned routines"). Hermes announces a shell
    // switch only to React, so our pages call this while one is on screen (useMounted).
    let off = null, sig = ''
    const labels = () => {
      const p = $doc.get()?.prefs || {}, t = k => ctx.i18n.t(k)
      const next = JSON.stringify([t('title'), t('nav'), t('s.quick'), t('s.pinned'), t('s.layouts'), p.navLabel, p.navIcon])
      if (next === sig) return
      sig = next
      if (off) off()
      const offs = [
        ctx.registerMany([
          { id: 'nav', area: SIDEBAR_NAV_AREA, data: { codicon: p.navIcon || 'dashboard', label: p.navLabel || t('nav'), path: PATH } },
          { id: 'open', area: PALETTE_AREA, data: { id: 'ultimate-dashboard.open', label: `${t('title')}: ${p.navLabel || t('nav')}`, keywords: ['today', 'dashboard', 'hermes'], run: () => host.navigate(PATH) } }
        ]),
        ctx.registerSettingsPage?.({
          id: 'settings', title: 'Ultimate Dashboard', icon: 'dashboard', render: general,
          children: [
            { id: 'quick-launch', title: t('s.quick'), render: quickLaunch },
            { id: 'pinned-cron', title: t('s.pinned'), render: pinned },
            { id: 'layouts', title: t('s.layouts'), render: layouts }
          ]
        })
      ]
      off = () => offs.forEach(f => f && f())
    }
    labels()
    R.relabel = labels
    ctx.i18n.onLocaleChange(labels)
    ctx.onDispose($doc.listen(labels))
    ctx.onDispose(() => { R.relabel = null; if (off) off() })
    ctx.onDispose(closePanel) // opened through host, so Hermes does not close it with the plugin

    // The status-bar chip comes and goes with its setting.
    let offChip = null
    const chip = () => {
      const on = !!STATUS_AREA && !!$doc.get()?.prefs.statusChip
      if (on && !offChip) offChip = ctx.register({ id: 'status', area: STATUS_AREA, order: 120, render: () => <StatusChip /> })
      else if (!on && offChip) { offChip(); offChip = null }
    }
    chip()
    ctx.onDispose($doc.listen(chip))
    ctx.onDispose(() => { if (offChip) offChip() })

    ctx.addEventListener(document, 'keydown', onEditKeys)

    // Keyboard shortcuts go through Hermes' own keybinding registry (KEYBINDS_AREA): Hermes resolves clashes
    // with its built-in keys (it wins), runs Cmd/Ctrl chords even while typing, and lists them under
    // Settings > Keyboard Shortcuts, where the user can rebind them. Re-registered when keys or labels change.
    let offKeys = null, keySig = ''
    const keys = () => {
      const d = $doc.get()
      if (!d) return
      const items = d.shortcuts.filter(s => s.key).map(s => ({ id: s.id, key: s.key, label: shortcutLabel(s) }))
      const next = JSON.stringify([ctx.i18n.t('title'), d.prefs.openKey, items])
      if (next === keySig) return
      keySig = next
      if (offKeys) offKeys()
      const group = ctx.i18n.t('title'), reg = (id, label, key, run) => ({ id, area: KEYBINDS_AREA, data: { id: `ultimate-dashboard.${id}`, label: `${group}: ${label}`, category: 'view', defaults: [key], run } })
      offKeys = ctx.registerMany([
        ...(d.prefs.openKey ? [reg('open-key', ctx.i18n.t('nav'), d.prefs.openKey, () => { if (!R.recording) host.navigate(PATH) })] : []),
        // Same as clicking the shortcut: the text is typed, never sent.
        ...items.map(i => reg(`sc.${i.id}`, i.label, i.key, () => { if (R.recording) return; const sc = $doc.get()?.shortcuts.find(x => x.id === i.id); if (sc) void launch(sc) }))
      ])
    }
    keys()
    ctx.i18n.onLocaleChange(() => { keySig = ''; keys() })
    ctx.onDispose($doc.listen(keys))
    ctx.onDispose(() => { if (offKeys) offKeys() })

    // The window itself moved to another machine or agent: every answer and kept question is the old one's, and the layout is
    // asked for again also when the place keeps its name. A chat of another agent coming to the front is not such a move, it
    // only changes the place (runtime.js). A machine name that only becomes known (null, then a value) is not one either.
    let machine = host.state.connectionId.get(), agent = host.state.gatewayProfile.get() || 'default'
    const windowMoved = () => {
      const m = host.state.connectionId.get() || machine, a = host.state.gatewayProfile.get() || 'default'
      const moved = a !== agent || (!!machine && m !== machine)
      machine = m; agent = a
      if (moved) { forgetWindow(); queryClient.resetQueries({ queryKey: [ctx.source] }); ask() }
    }
    forgetWindow() // module state outlives disable -> enable
    for (const a of [host.state.connectionId, host.state.gatewayProfile]) ctx.onDispose(a.listen(windowMoved))

    // Clarify questions only arrive as events; approvals re-fetch on their events.
    // A new approval may come from a session the active list has not seen yet: refresh both.
    const refetch = () => { queryClient.invalidateQueries({ queryKey: [ctx.source, 'active'] }); queryClient.invalidateQueries({ queryKey: [ctx.source, 'approvals'] }) }
    ctx.onEvent('clarify.request', ev => {
      const sid = ev.session_id || ev.payload?.session_id
      if (sid) $clarify.set({ ...$clarify.get(), [sid]: { request_id: ev.payload?.request_id || ev.payload?.prompt_id, question: ev.payload?.question || '' } })
      queryClient.invalidateQueries({ queryKey: [ctx.source, 'active'] })
    })
    // Optional toast for a new approval, at most one per request_id (the event can be replayed on reconnect).
    const told = new Set()
    ctx.onEvent('approval.request', ev => {
      refetch()
      const p = ev.payload || {}, rid = p.request_id
      if (!$doc.get()?.prefs.notifyApprovals || !rid || told.has(rid)) return
      told.add(rid)
      if (told.size > 200) told.delete(told.values().next().value)
      const text = visible(String(p.description || p.tool_name || '').slice(0, 120))
      // R.t, not ctx.i18n.t: the host leaves {text} unfilled.
      host.notify({ kind: 'info', message: text ? R.t('ap.newT', { text }) : R.t('ap.new') })
    })
    ctx.onEvent('approval.cancelled', refetch)
    // The local gateway ends a prompt with *.settled, whoever answered it: { prompt_id, execution_generation }, the session on the event.
    ctx.onEvent('approval.settled', refetch)
    const forget = sid => { const c = { ...$clarify.get() }; delete c[sid]; $clarify.set(c) }
    ctx.onEvent('clarify.settled', ev => {
      const sid = ev.session_id, id = ev.payload?.prompt_id
      if (sid && id && $clarify.get()[sid]?.request_id === id) forget(sid) // a newer question of the same chat stays
      refetch()
    })
    // "Only when I press Refresh" marks the answers old without fetching.
    const moved = (...keys) => { const refetchType = $doc.get()?.prefs.refresh === 'manual' ? 'none' : 'active'; for (const k of keys) queryClient.invalidateQueries({ queryKey: [ctx.source, k], refetchType }) }
    // A job ran or changed: the list and every Job result card re-read, and the Inbox its result may land in.
    ctx.onEvent('cron.changed', () => { queryClient.invalidateQueries({ queryKey: [ctx.source, 'cron'] }); queryClient.invalidateQueries({ queryKey: [ctx.source, 'job-output'] }); moved('inbox') })
    ctx.onEvent('projects.changed', () => moved('projects'))
    // Workers started or ended: the Live tasks and Workers cards re-read at once, then at most once a second in a burst. Hermes sends these only for
    // chats this window has open, so the polls stay the base.
    let wait = false, more = false
    const workersMoved = () => {
      if (wait) { more = true; return }
      moved('live', 'delegation')
      wait = true
      ctx.setTimeout(() => { wait = false; if (more) { more = false; workersMoved() } }, 1000)
    }
    for (const type of ['subagent.spawn_requested', 'subagent.start', 'subagent.complete']) ctx.onEvent(type, workersMoved)
    // Chats changed on disk. While a turn runs Hermes sends this every ~2 s: the live list (small, approvals follow it) re-reads
    // each time and once more 10 s later (a chat starts to wait just after its tool call is written, and sends nothing then), the stored list, the Inbox
    // (Hermes' own Inbox follows this event too), the Live tasks card and the Worker status (Workers of a chat this window has not opened send no event of
    // their own) at most every 10 s (Hermes' own sidebar waits as long).
    // "Only when I press Refresh" keeps those four still and only marks them old. Queries with no card on screen are never fetched here: with only the status-bar chip
    // (R.mounts 0) the live list is marked old and the chip's own poll reads it, else one small chip would ask every ~2 s.
    let later = null
    const readActive = () => queryClient.invalidateQueries({ queryKey: [ctx.source, 'active'], refetchType: R.mounts > 0 ? 'active' : 'none' })
    ctx.onEvent('sessions.changed', () => {
      readActive()
      later ||= ctx.setTimeout(() => { later = null; readActive(); moved('sessions', 'inbox', 'live', 'delegation') }, 10e3)
    })
    ctx.onEvent('message.complete', ev => {
      const sid = ev.session_id
      if (sid && $clarify.get()[sid]) forget(sid)
      refetch()
    })
  }
}
