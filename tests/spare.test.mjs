// Spare quota: when part of a plan is about to go unused, and the model a big task opens on. Pure; the card itself is drawn in quiet.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SPARE, spareOf, taskModel, otherProvider } from '../src/state/spare.js'
import { spareQuiet } from '../src/state/quiet.js'

const now = Date.parse('2027-01-01T12:00:00Z'), DAY = 864e5
const at = days => new Date(now + days * DAY).toISOString()
const win = (label, used_percent, days, more) => ({ label, used_percent, ...(days == null ? {} : { resets_at: at(days) }), ...more })
const week = (used, days = 1, more) => win('Weekly', used, days, more)
const row = (...windows) => ({ slug: 'a', name: 'A', windows })
const of = (...windows) => spareOf(row(...windows), now)
const left = (...windows) => of(...windows)?.left ?? null

test('spare: the limits are 3 days and 20%', () => assert.deepEqual(SPARE, { days: 3, pct: 20 }))

test('spare: at the average pace of the week, what would be left at the reset', () => {
  const w = week(30, 1) // 6 of 7 days gone, 5% a day
  assert.deepEqual(spareOf(row(w), now), { left: 65, w, tight: [] })
  assert.equal(left(win('Current week', 30, 1)), 65); assert.equal(left(win('CURRENT WEEK', 30, 1)), 65, 'any case')
})

test('spare: the reset is in more than 0 and at most 3 days', () => {
  assert.equal(left(week(30, 3)), 48); assert.equal(left(week(30, 3.001)), null)
  assert.equal(left(week(30, 0)), null); assert.equal(left(week(30, -1)), null)
  assert.equal(left(week(30, null)), null, 'no reset time')
  assert.equal(left(week(0, null)), null, 'nothing used and no reset time')
  assert.equal(left(week(0, 4)), null, 'nothing used, too early')
})

test('spare: at least 20% would go unused', () => {
  assert.equal(left(week(68.6, 1)), 20); assert.equal(left(week(70, 1)), null, '18% left')
})

test('spare: nothing used is all of it; a projection that reaches the limit or no projection gives nothing', () => {
  assert.equal(left(week(0, 2)), 100)
  assert.equal(left(week(90, 2)), null, 'reaches the limit before the reset')
  assert.equal(left(week(100, 1)), null)
})

test('spare: a dated reading is not live', () => assert.equal(spareOf({ ...row(week(30)), staleAt: at(-1) }, now), null))

test('spare: only the weekly window of the whole account; another label has no known length', () => {
  for (const label of ['Opus week', 'This week', 'This month', 'Monthly', 'Session', '7 day', 'Weekly quota']) assert.equal(left(win(label, 10, 1)), null, label)
  assert.equal(left(week(10, 1, { scope: 'model' })), null, 'one model family')
  assert.equal(left(week(10, 1, { scope: 'account' })), 88)
})

test('spare: of two weekly windows the one with less left counts, in either order', () => {
  const a = week(30, 1), b = win('Current week', 60, 1)
  assert.equal(left(a, b), 30); assert.equal(left(b, a), 30)
  assert.equal(left(a, win('Current week', 80, 1)), null)
})

test('spare: a monthly cap that is full takes the rest with it; a window that resets before the week does not', () => {
  const w = week(30, 2)
  assert.equal(left(w, win('Monthly', 100, 20)), null)
  assert.equal(left(w, win('API key quota', 100, null)), null, 'no reset time')
  assert.equal(left(w, win('Monthly', 100, 2)), null, 'resets with the week, not before it')
  const early = win('Session', 100, 0.1)
  assert.deepEqual(of(w, early), { left: 58, w, tight: [early] })
})

test('spare: a named week caps one model family only, and is listed as tight', () => {
  const w = week(30, 2), named = [win('Opus week', 100, 5), win('Fable week', 100, 5), win('Anything', 100, 5, { scope: 'model' })]
  assert.deepEqual(of(w, ...named).tight, named)
  assert.equal(left(w, ...named), 58)
})

test('spare: tight holds the other windows at or over the warning level', () => {
  const w = week(30, 1), full = win('Session', 90, 0.1)
  assert.deepEqual(of(w, full, win('Monthly', 89, 20)).tight, [full])
})

test('quiet: with rows and none with spare quota; with no rows at all the card is drawn', () => {
  assert.equal(spareQuiet([], now), false)
  assert.equal(spareQuiet([row(week(80))], now), true)
  assert.equal(spareQuiet([row(week(80)), row(week(30))], now), false)
})

test('model: the task\'s own, else the plugin\'s default, else the one model.options answers; null when none is known', () => {
  const options = { model: 'o', provider: 'op', providers: [] }, def = { model: 'd', provider: 'dp' }
  assert.deepEqual(taskModel({ model: 'm', provider: 'mp' }, def, options), { model: 'm', provider: 'mp' })
  assert.deepEqual(taskModel({ model: null, provider: null }, def, options), { model: 'd', provider: 'dp' })
  assert.deepEqual(taskModel({}, null, options), { model: 'o', provider: 'op' })
  assert.deepEqual(taskModel({ model: 'm', provider: null }, def, options), { model: 'm', provider: null }, 'never the provider of another model')
  for (const provider of ['', 'auto']) assert.deepEqual(taskModel({}, null, { model: 'o', provider }), { model: 'o', provider: null })
  for (const o of [undefined, {}, { model: '', provider: 'op' }]) assert.equal(taskModel({}, null, o), null)
})

test('model: from model.options the provider is the slug of the current row, so an alias or a bare custom name reads as Hermes lists it', () => {
  const options = provider => ({ model: 'o', provider, providers: [{ slug: 'anthropic' }, { slug: 'custom:foo', is_current: true }] })
  assert.deepEqual(taskModel({}, null, options('foo')), { model: 'o', provider: 'custom:foo' })
  assert.deepEqual(taskModel({}, null, options('')), { model: 'o', provider: 'custom:foo' })
  assert.deepEqual(taskModel({}, { model: 'd', provider: 'dp' }, options('foo')), { model: 'd', provider: 'dp' }, 'only for the profile default')
  assert.deepEqual(taskModel({ model: 'm' }, null, options('foo')), { model: 'm', provider: null })
})

test('note: the row of model.options, only when it has nothing to spare and another one does', () => {
  const m = provider => ({ model: 'x', provider }), list = [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }]
  assert.equal(otherProvider(m('b'), ['a'], list), list[1])
  assert.equal(otherProvider(m('a'), ['a', 'c'], list), null)
  assert.equal(otherProvider(m('b'), [], list), null, 'nobody has spare quota')
  assert.equal(otherProvider(m(null), ['a'], list), null); assert.equal(otherProvider(null, ['a'], list), null)
  assert.equal(otherProvider(m('claude'), ['anthropic'], list), null, 'a name that is not on the list says nothing')
  assert.equal(otherProvider(m('b'), ['a'], undefined), null, 'no list yet')
})
