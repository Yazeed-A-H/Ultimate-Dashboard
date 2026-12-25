import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pushSample, restoreHistory, sparkPoints } from '../src/state/spark.js'

test('pushSample: samples older than 6 hours drop out', () => {
  const H = 3600
  assert.deepEqual(pushSample([[0, 1], [H, 2], [6 * H, 3]], 7 * H, 4), [[H, 2], [6 * H, 3], [7 * H, 4]]) // exactly 6 h old stays
  assert.deepEqual(pushSample([[0, 1], [10, 2]], 30 * H, 3), [[30 * H, 3]])
})

test('restoreHistory: the same machine gets its valid, older samples back', () => {
  const cpu = [[10, 1], [20, 2.5]], mem = [[10, 50], [20, 51]]
  assert.deepEqual(restoreHistory({ host: 'a', cpu, mem }, 'a', 30), { host: 'a', cpu, mem })
  assert.deepEqual(restoreHistory({ host: 'b', cpu, mem }, 'a', 30), { host: 'a', cpu: [], mem: [] }) // another gateway machine
})

test('restoreHistory: corrupt storage never throws and never blocks new samples', () => {
  const empty = { host: 'a', cpu: [], mem: [] }
  for (const raw of [null, undefined, 5, 'x', [], {}, { host: 'a' }, { host: 'a', cpu: 'x', mem: {} }, { host: 'a', cpu: [null, 1, [], [1], ['1', 2], [1, null], [NaN, 1], [1, -1], [1, 101], [1, 2, 3]], mem: null }]) assert.deepEqual(restoreHistory(raw, 'a', 100), empty, JSON.stringify(raw))
  // a stored time in the future (clock moved, or a bad value) would make pushSample refuse everything after it
  assert.deepEqual(restoreHistory({ host: 'a', cpu: [[10, 1], [1e12, 2], [30, 3], [20, 4]], mem: [] }, 'a', 100).cpu, [[10, 1], [30, 3]]) // out of order is dropped too
  assert.equal(restoreHistory({ host: 'a', cpu: Array.from({ length: 500 }, (_, i) => [i, 1]), mem: [] }, 'a', 1000).cpu.length, 60)
})

test('pushSample: caps, dedupes by time, ignores bad input, never mutates', () => {
  let b = []
  for (let i = 1; i <= 5; i++) b = pushSample(b, i, i * 10, 3)
  assert.deepEqual(b, [[3, 30], [4, 40], [5, 50]])
  const same = pushSample(b, 5, 1)
  assert.equal(same, b) // repeated at
  assert.equal(pushSample(b, 4, 1), b) // older at
  assert.equal(pushSample(b, 6, NaN), b)
  assert.equal(pushSample(b, undefined, 1), b)
  assert.equal(b.length, 3)
})

test('sparkPoints: fixed 0-100 scale, bounds, short series', () => {
  assert.equal(sparkPoints([], 10, 10), '')
  assert.equal(sparkPoints([50], 10, 10), '')
  assert.equal(sparkPoints([0, 100], 10, 20), '0,20 10,0')
  assert.equal(sparkPoints([5, 5, 5], 10, 10), '0,9.5 5,9.5 10,9.5')
  assert.equal(sparkPoints([-5, 150], 10, 10), '0,10 10,0') // clamped
})
