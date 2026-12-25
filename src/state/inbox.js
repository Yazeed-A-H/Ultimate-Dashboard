import { maskSecrets } from './logs.js'

const str = v => (typeof v === 'string' ? v : '')

// inbox.list answer -> what the card shows, newest first. Every field may be missing. The preview is Hermes' own (start of the result, one line).
export function inboxList(r) {
  const items = (Array.isArray(r?.items) ? r.items : []).filter(x => x && typeof x === 'object')
    .map(x => ({ id: str(x.session_id), name: str(x.job_name) || str(x.job_id), at: x.delivered_at || null, preview: maskSecrets(str(x.preview).replace(/\s+/g, ' ').trim()), unread: x.unread === true, running: x.running === true }))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
  return { items, unread: Number.isFinite(r?.unread_count) ? r.unread_count : items.filter(i => i.unread).length }
}
