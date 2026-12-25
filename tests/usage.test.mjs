import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gatherPlan, planUsage } from '../src/state/usage.js'

// One test per form of model.options providers[].usage (Hermes tui_gateway/contracts/config_free_tier_control.py:618-721, hermes_cli/inventory.py:363-470).
const NOW = Date.parse('2026-12-25T12:00:00Z'), later = '2026-12-25T15:00:00+00:00', past = '2026-12-25T11:00:00+00:00'
const w = (label, used_percent, resets_at = later) => ({ label, used_percent, resets_at, scope: 'account' })
const prov = (usage, more) => ({ slug: 'p', name: 'Prov', authenticated: true, ...(usage ? { usage } : {}), ...more })

test('windows: used as they are; a window past its reset or without a number is dropped', () => {
  assert.deepEqual(planUsage(prov({ windows: [w('Session', 12), w('Weekly', 40, null), w('Old', 99, past), { label: 'x' }] }), NOW),
    { slug: 'p', name: 'Prov', windows: [w('Session', 12), w('Weekly', 40, null)], cached: true })
  assert.equal(planUsage({ slug: 'q', usage: { windows: [w('Session', 0)] } }, NOW).name, 'q')
})

test('usage_pending and a pool nobody has read yet are "pending"', () => {
  assert.equal(planUsage(prov(null, { usage_pending: true }), NOW), 'pending')
  assert.equal(planUsage(prov({ windows: [], accounts: [{ id: 'a', state: 'unknown', windows: [] }] }), NOW), 'pending')
})

test('last_known: shown with its as_of; not after it expired', () => {
  const last = more => prov({ windows: [], last_known: { windows: [w('Weekly', 70)], as_of: past, expires_at: later, reason: 'failed', retry_at: later, ...more } })
  assert.deepEqual(planUsage(last(), NOW), { slug: 'p', name: 'Prov', windows: [w('Weekly', 70)], staleAt: past })
  assert.equal(planUsage(last({ expires_at: past }), NOW), null)
  assert.equal(planUsage(last({ windows: [w('Weekly', 70, past)] }), NOW), null)
  assert.equal(planUsage(last({ as_of: undefined }), NOW), null, 'an undated old reading would look live')
})

test('accounts: each account with windows, by number (never its label or id); the provider itself stands on the least used one', () => {
  const r = planUsage(prov({ windows: [], accounts: [
    { id: 'id-1', label: 'me@example.com', state: 'limited', windows: [w('Session', 100)] }, { id: 'id-2', label: '', state: 'unknown', windows: [] }, { id: 'id-3', label: 'x', state: 'ready', windows: [w('Session', 5), w('Weekly', 30)] }] }), NOW)
  assert.deepEqual(r.accounts, [{ n: 1, windows: [w('Session', 100)] }, { n: 3, windows: [w('Session', 5), w('Weekly', 30)] }])
  assert.equal(r.cached, true)
  assert.deepEqual(r.windows, r.accounts[1].windows, 'Health: one full account of a pool is not a full provider')
  assert.doesNotMatch(JSON.stringify(r), /example|id-\d/)
  assert.equal(planUsage(prov({ accounts: [{ id: 'a', state: 'ready', windows: [w('Session', 5)] }] }), NOW).accounts, undefined, 'a single account needs no number')
})

test('on_demand, unavailable, no usage key and odd answers have no reading here', () => {
  for (const p of [prov({ on_demand: true }), prov({ windows: [], unavailable: true }), prov(), prov({ windows: 'x', accounts: {} }), undefined, {}]) assert.equal(planUsage(p, NOW), null)
})

// gatherPlan: `cli(slugs)` stands for today's `hermes usage` path.
const setup = again => {
  const asked = []; let reads = 0
  return { asked, reads: () => reads, reread: async () => { reads++; return again }, cli: async slugs => { asked.push(...slugs); return slugs.map(slug => ({ slug, name: slug, windows: [w('cli', 1)], title: 'T' })) } }
}
const live = slug => ({ slug, name: slug, usage: { windows: [{ label: 'Session', used_percent: 1 }] } }), cold = slug => ({ slug, name: slug, usage_pending: true }), none = slug => ({ slug, name: slug })

test('gather: no process for a provider with a reading, the CLI for one without, provider order kept', async () => {
  const s = setup()
  const rows = await gatherPlan([none('a'), live('b'), none('c')], s.reread, s.cli)
  assert.deepEqual(rows.map(r => [r.slug, r.windows[0].label]), [['a', 'cli'], ['b', 'Session'], ['c', 'cli']])
  assert.deepEqual(s.asked, ['a', 'c']); assert.equal(s.reads(), 0)
})

test('gather: pending asks model.options once more, then only what is still cold goes to the CLI', async () => {
  const s = setup([live('a'), cold('b'), none('c')])
  const rows = await gatherPlan([cold('a'), cold('b'), cold('c'), cold('gone')], s.reread, s.cli)
  assert.equal(s.reads(), 1, 'one re-read, no loop')
  assert.deepEqual(s.asked, ['b', 'c', 'gone'])
  assert.deepEqual(rows.map(r => r.windows[0].label), ['Session', 'cli', 'cli', 'cli'])
})

test('gather: a failed re-read falls back to the CLI instead of failing the card', async () => {
  const s = setup()
  const rows = await gatherPlan([live('a'), cold('b')], async () => { throw new Error('socket closed') }, s.cli)
  assert.deepEqual(rows.map(r => r.slug), ['a', 'b']); assert.deepEqual(s.asked, ['b'])
})
