import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inboxList } from '../src/state/inbox.js'
import { orUnavailable } from '../src/state/rpc.js'

// Row shape: Hermes tui_gateway/contracts/canonical.py:572-586 (InboxItem, InboxListResult).
const item = (id, at, more) => ({ session_id: id, job_id: 'j', job_name: 'Morning brief', delivered_at: at, preview: 'Three things today', unread: false, running: false, ...more })

test('inbox: newest first, unread and running only when they are true, Hermes\' own unread count', () => {
  const r = inboxList({ items: [item('a', 100), item('b', 300, { unread: true }), item('c', 200, { running: true })], unread_count: 7 })
  assert.deepEqual(r.items.map(i => i.id), ['b', 'c', 'a'])
  assert.deepEqual(r.items[0], { id: 'b', name: 'Morning brief', at: 300, preview: 'Three things today', unread: true, running: false })
  assert.equal(r.items[1].running, true)
  assert.equal(r.unread, 7, 'the count covers more than the listed page')
})

test('inbox: missing fields and a missing list do not throw; the count falls back to the rows', () => {
  assert.deepEqual(inboxList(undefined), { items: [], unread: 0 })
  assert.deepEqual(inboxList({ items: null, unread_count: 0 }), { items: [], unread: 0 })
  const r = inboxList({ items: [null, 'x', {}, { session_id: 's', job_id: 'job-1', unread: true }] })
  assert.deepEqual(r.items, [{ id: '', name: '', at: null, preview: '', unread: false, running: false }, { id: 's', name: 'job-1', at: null, preview: '', unread: true, running: false }])
  assert.equal(r.unread, 1)
})

test('inbox: the preview is one line, with key-like text masked', () => {
  const key = 'sk-' + 'abcdefghijklmnopqrstuvwx1234'
  const [i] = inboxList({ items: [item('a', 1, { preview: 'line one\n\n  line two  api_key=' + key })] }).items
  assert.match(i.preview, /^line one line two /)
  assert.doesNotMatch(i.preview, /abcdefghijklmnop/)
})

test('a method the host does not know is "not available" data; every other failure stays an error', async () => {
  const fail = (message, code) => orUnavailable(Promise.reject(Object.assign(new Error(message), code === undefined ? {} : { code })))
  assert.deepEqual(await fail('unknown method: inbox.list — not available on this Hermes backend', -32601), { available: false })
  assert.deepEqual(await fail('unknown method: inbox.list'), { available: false }, 'an error that lost its code on the way')
  await assert.rejects(fail('permission_denied', 4003), /permission_denied/)
  await assert.rejects(fail('unknown method inside another failure', 5061), /inside/, 'a code decides before the text')
  await assert.rejects(fail('request timed out: inbox.list'), /timed out/)
  assert.deepEqual(await orUnavailable(Promise.resolve({ items: [] })), { items: [] })
})
