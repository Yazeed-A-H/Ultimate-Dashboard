// The status-bar chip: the health light and how many requests wait for the user. States and counts only.
// Hermes mounts it while its status bar is on screen (classic: the bottom bar; redesign: the open bar in Advanced mode, or Settings › System while it is collapsed), so with
// no bar nothing is read. Four reads, the cards' own queries: host.status, cron.manage list, session.active_list, and approval.pending for busy chats.
// They follow "Refresh cards" and React Query pauses them in a hidden window. MCP servers and plan usage are left out on purpose: plan usage starts a
// `hermes usage` process per provider, too much for a bar that is always there.
import { host } from '@hermes/plugin-sdk'
import { evaluateHealth } from '../state/health.js'
import { useApprovals, useCron, useStatus } from './data.js'
import { Icon } from './icon.jsx'
import { useTime } from './parts.jsx'
import { useDoc, useT } from './runtime.js'

export const PATH = '/ultimate-dashboard'
const STALE_MS = 10 * 60e3 // twice the slowest refresh; "Only when I press Refresh" gets here too, and an old green light would mislead
const GLYPH = { ok: 'check', warn: 'warning', bad: 'error' }

export function StatusChip() {
  const t = useT(), doc = useDoc(), { ago, n } = useTime(), s = useStatus(), c = useCron(), a = useApprovals()
  const at = Math.min(s.dataUpdatedAt || 0, c.dataUpdatedAt || 0), waiting = a.data?.length || 0
  let level = evaluateHealth({ status: s.data, cron: c.data }).level, text
  if (level === 'ok' && a.error) level = 'unknown' // a request could be waiting unseen
  if (s.isLoading || c.isLoading) { level = 'unknown'; text = t('st.loading') }
  else if (at && Date.now() - at > STALE_MS) { level = 'unknown'; text = t('st.stale', { t: ago(at) }) }
  const name = doc?.prefs.navLabel || t('nav')
  const label = [name, `${t('card.health')}: ${text || t('hl.' + level)}`, waiting ? t('chip.waiting', { n: n(waiting) }) : ''].filter(Boolean).join(' · ')
  return (
    <button type="button" className="ht-chip" data-tone={GLYPH[level] ? level : undefined} aria-label={label} title={label} onClick={() => host.navigate(PATH)}>
      <Icon name={GLYPH[level] || 'question'} /><bdi dir="auto">{name}</bdi>{waiting ? <span className="ht-chip-n">{n(waiting)}</span> : null}
    </button>
  )
}
