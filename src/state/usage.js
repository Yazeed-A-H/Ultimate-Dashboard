// Plan usage out of model.options providers[].usage, so no `hermes usage` process is needed for a provider Hermes has already read.
const list = v => (Array.isArray(v) ? v : [])
// A window past its reset says nothing about now (Hermes' own pickers drop it too).
const current = (ws, now) => list(ws).filter(w => Number.isFinite(w?.used_percent) && !(Date.parse(w.resets_at) <= now))
const most = a => Math.max(...a.windows.map(w => w.used_percent))

// One provider row -> { slug, name, windows, accounts?, cached?, staleAt? } (the same shape the CLI path gives; cached: read by Hermes at a time it does not tell, up to 15 minutes ago), 'pending' (Hermes is still reading), or null (nothing here: ask the CLI).
export function planUsage(p, now = Date.now()) {
  const u = p?.usage, row = (windows, more) => ({ slug: p.slug, name: p.name || p.slug, windows, ...more })
  const pool = list(u?.accounts), accounts = pool.map((a, i) => ({ n: i + 1, windows: current(a?.windows, now) })).filter(a => a.windows.length)
  // Accounts go by number: a label can be an e-mail address. The provider's own windows are its least used account, because Hermes moves on from a full one.
  if (accounts.length) return row(accounts.reduce((a, b) => (most(b) < most(a) ? b : a)).windows, { cached: true, ...(pool.length > 1 ? { accounts } : {}) })
  const live = current(u?.windows, now)
  if (live.length) return row(live, { cached: true })
  const last = u?.last_known, known = Date.parse(last?.expires_at) > now ? current(last.windows, now) : []
  if (known.length && last.as_of) return row(known, { staleAt: last.as_of }) // never without its date
  return p?.usage_pending || pool.some(a => a?.state === 'unknown') ? 'pending' : null
}

// Rows for signed-in providers. `reread()` returns fresh provider rows after a short wait and runs at most once; `cli(slugs)` is the `hermes usage` path.
export async function gatherPlan(provs, reread, cli) {
  const got = new Map(), cold = [], ask = []
  for (const p of provs) { const r = planUsage(p); if (r === 'pending') cold.push(p.slug); else if (r) got.set(p.slug, r); else ask.push(p.slug) }
  const [rows, again] = await Promise.all([cli(ask), cold.length ? reread().catch(() => []) : []])
  const late = cold.filter(slug => { const r = planUsage(again.find(p => p.slug === slug)); return r && r !== 'pending' ? void got.set(slug, r) : true })
  for (const r of [...rows, ...await cli(late)]) got.set(r.slug, r)
  return provs.map(p => got.get(p.slug)).filter(Boolean)
}
