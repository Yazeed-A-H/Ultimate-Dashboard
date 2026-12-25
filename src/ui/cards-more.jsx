// Card bodies added in v0.6 (same contract as cards.jsx, which registers them in BODIES).
import { compact, money } from '../state/spend.js'
import { List } from './cards.jsx'
import { useInbox, useProjects } from './data.js'
import { Icon } from './icon.jsx'
import { Auto, LinkRow, Ltr, Meta, Q, Tone, Updated, useCard, useTime, visible } from './parts.jsx'
import { useT } from './runtime.js'

// The host does not know the method: the standard "Not available" box, with the reason in the user's language.
const withReason = (q, reason) => (q.data?.available === false ? { ...q, data: { available: false, reason } } : q)

// ---------- inbox: results of the scheduled jobs that deliver to Hermes' Inbox. Read only: opening an item marks it read in Hermes itself, never from here. ----------
export function Inbox() {
  const t = useT(), { n, ago } = useTime(), q = useInbox()
  return {
    meta: q.data?.unread ? <span className="ht-count" title={t('inb.unread')}>{n(q.data.unread)}</span> : null,
    body: <Q q={withReason(q, t('st.noMethod'))}>{d => <List items={d.items} empty={t('inb.none')} render={(x, i) => {
      const preview = visible(x.preview) || (x.running ? '' : t('inb.noPreview'))
      return (
        <LinkRow key={x.id || i} id={x.id}>
          <div className="ht-rw">
            <p className="ht-rw-t"><Auto>{visible(x.name) || '—'}</Auto></p>
            {x.at ? <span className="ht-rw-time">{ago(x.at)}</span> : null}
            <p className="ht-rw-m ht-inb-m">
              {x.running ? <Tone tone="accent">{t('inb.running')}</Tone> : null}
              {x.unread ? <Tone tone="ok">{t('inb.unread')}</Tone> : null}
              {preview ? <span className="ht-inb-p" dir="auto" title={preview}>{preview}</span> : null}
            </p>
          </div>
        </LinkRow>
      )
    }} />}</Q>,
    foot: <Updated q={q} />
  }
}

// ---------- projects ----------
// No click: opening a project is a sidebar view in Desktop that also sets the active project, and the plugin SDK has no door for it.
export function Projects() {
  const t = useT(), { n, ago, locale } = useTime(), { show } = useCard(), q = useProjects()
  return {
    meta: q.data?.count ? <span className="ht-count">{n(q.data.count)}</span> : null,
    body: <Q q={withReason(q, t('st.noMethod'))}>{d => <List items={d.items} empty={t('prj.none')} render={p => (
      <li className="ht-row" key={p.id} style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
        <div className="ht-f-r">
          <span className="ht-f-i" aria-hidden="true" style={p.color ? { color: p.color } : undefined}><Icon name={p.icon || (p.home ? 'home' : 'root-folder')} /></span>
          <div className="ht-rw" style={{ flex: 1 }}>
            <p className="ht-rw-t" title={p.home ? t('prj.homeD') : undefined}><Auto>{p.home ? t('prj.home') : visible(p.label) || '—'}</Auto></p>
            {p.at ? <span className="ht-rw-time">{ago(p.at)}</span> : null}
            <Meta>
              {p.active ? <Tone tone="accent">{t('prj.active')}</Tone> : null}
              {p.chats != null ? <span>{t('prj.chats', { n: p.chats })}</span> : null}
              {show('tokens') && p.tokens ? <span title={t('sp.tokensD')}>{t('sp.tokN', { n: compact(locale, p.tokens) })}</span> : null}
              {show('cost') && p.cost ? <span title={t('prj.costD')}><Ltr>{money(locale, p.cost)}</Ltr></span> : null}
            </Meta>
          </div>
        </div>
      </li>)} />}</Q>,
    foot: <Updated q={q} />
  }
}
