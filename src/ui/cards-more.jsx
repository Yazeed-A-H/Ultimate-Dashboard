// Card bodies added after v0.5 (same contract as cards.jsx, which registers them in BODIES).
import { Button, host, Textarea } from '@hermes/plugin-sdk'
import { useState } from 'react'
import { shortcutDraft, shortcutLabel } from '../state/format.js'
import { ask, inboxQuiet, spareQuiet } from '../state/quiet.js'
import { otherProvider, spareOf, taskModel } from '../state/spare.js'
import { compact, money } from '../state/spend.js'
import { List, settingsHref, trUsage } from './cards.jsx'
import { useInbox, useModels, useProjects, useUsage } from './data.js'
import { Icon } from './icon.jsx'
import { Auto, Empty, LinkRow, Ltr, Meta, ModelName, Q, Tone, Updated, useCard, useTime, visible } from './parts.jsx'
import { launch, removeShortcut } from './quick.js'
import { menuDir, R, useDoc, useT } from './runtime.js'

// The host does not know the method: the standard "Not available" box, with the reason in the user's language.
const withReason = (q, reason) => (q.data?.available === false ? { ...q, data: { available: false, reason } } : q)

// ---------- inbox: results of the scheduled jobs that deliver to Hermes' Inbox. Read only: opening an item marks it read in Hermes itself, never from here. ----------
export function Inbox() {
  const t = useT(), { n, ago } = useTime(), q = useInbox()
  return {
    meta: q.data?.unread ? <span className="ht-count" title={t('inb.unread')}>{n(q.data.unread)}</span> : null,
    quiet: ask(q, inboxQuiet), at: q.dataUpdatedAt,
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

// ---------- spare quota: the part of a plan about to go unused, and the big tasks saved for it ----------
// A task only opens as a typed draft, and always on a named model: a new chat would otherwise take the one last picked in the composer.
function Task({ sc, defaultModel, models, spare }) {
  const t = useT()
  const m = taskModel(sc, defaultModel, models.data), other = otherProvider(m, spare, models.data?.providers)
  const note = other ? t('sq.other', { name: other.name || other.slug }) : !m && !models.isLoading ? t('sq.noModel') : ''
  // A provider that is not on the list (an alias, `auto`) gets no note, so the row shows the model instead of staying silent.
  const unlisted = m && models.data && !models.data.providers?.some(p => p.slug === m.provider)
  const full = shortcutDraft(sc).trim(), name = shortcutLabel(sc)
  return (
    <li>
      <button type="button" className="ht-row-link ht-off" aria-disabled={!m || undefined} title={full} aria-label={[t('sq.open', { name }), note].filter(Boolean).join('. ')} onClick={() => (m ? launch({ ...sc, target: 'new', ...m }) : undefined)}>
        <span className="ht-sq-x">
          <span className="ht-sq-l" dir="auto">{sc.label || full}</span>
          {sc.model || unlisted ? <ModelName model={m.model} className="ht-us-l ht-us-v" /> : null}
          {note ? <Tone tone="warn">{note}</Tone> : null}
        </span>
      </button>
      <Button size="icon-xs" variant="ghost" className="ht-act" aria-label={`${t('act.delete')}: ${name}`} onClick={() => removeShortcut(sc)}><Icon name="trash" /></Button>
    </li>
  )
}

export function Spare() {
  const t = useT(), { p, when } = useTime(), q = useUsage(), models = useModels(), doc = useDoc()
  const [text, setText] = useState('')
  const rows = q.data || []
  const spare = rows.flatMap(u => { const s = spareOf(u); return s ? [{ u, ...s }] : [] }).sort((a, b) => b.left - a.left)
  const tasks = doc.shortcuts.filter(sc => sc.parked)
  const figures = w => [t('u.used', { p: p(w.used_percent) + '%' }), w.resets_at ? t('u.resets', { t: when(w.resets_at, true) }) : ''].filter(Boolean).join(' · ')
  const add = e => { e.preventDefault(); if (R.store.addShortcut({ prompt: text, parked: true })) setText('') }
  return {
    quiet: ask(q, data => spareQuiet(data)), at: q.dataUpdatedAt,
    body: <>
      <Q q={q} wait={t('u.loading')}>{() => spare.length ? <ul className="ht-rows">{spare.map(({ u, w, left, tight }) => (
        <li key={u.slug} className="ht-us">
          <p className="ht-us-h"><Auto>{u.name}</Auto></p>
          <p className="ht-us-l">{t('sq.left', { p: p(left) + '%' })}</p>
          <p className="ht-us-l ht-us-v"><span><span><Auto>{trUsage(t, w.label)}</Auto> · {figures(w)}</span></span></p>
          {tight.map(x => <p key={x.label} className="ht-us-l"><Tone tone="warn"><span><Auto>{trUsage(t, x.label)}</Auto> · {figures(x)}</span></Tone></p>)}
        </li>
      ))}</ul> : <Empty text={t(rows.length ? 'sq.none' : 'u.none')} />}</Q>
      <h3 className="ht-sub-t">{t('sq.tasks')}</h3>
      <List items={tasks} limit={8} empty={t('sq.noTasks')} render={sc => <Task key={sc.id} sc={sc} defaultModel={doc.prefs.defaultModel} models={models} spare={spare.map(x => x.u.slug)} />} />
      <form className="ht-sq-add" onSubmit={add}>
        <Textarea className="ht-textarea ht-ql-in" rows={2} dir={text.trim() ? 'auto' : menuDir()} value={text} maxLength={2000} aria-label={t('sq.addL')} placeholder={t('sq.addL')} onChange={e => setText(e.target.value)} />
        <Button type="submit" size="sm" variant="outline" className="ht-off" aria-disabled={!text.trim() || undefined}>{t('act.add')}</Button>
      </form>
    </>,
    foot: <>
      <Updated q={q} k={rows.some(u => u.cached) ? 'u.cached' : undefined} />
      <button type="button" className="ht-link" onClick={() => host.navigate(settingsHref('quick-launch'))}>{t('sq.edit')}</button>
    </>
  }
}
