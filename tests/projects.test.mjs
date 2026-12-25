import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectList } from '../src/state/projects.js'
import { sanitizeOptions } from '../src/state/cards.js'

// Node shape: Hermes tui_gateway/contracts/projects_pets.py:280-320 (ProjectTreeNode, ProjectsTreeResult).
const node = (id, lastActive, more) => ({ id, label: id.toUpperCase(), path: '/Users/x/' + id, color: null, icon: null, isAuto: false, isNoProject: false, sessionCount: 2, lastActive, totalTokens: 10, totalCostUsd: 0.5, repos: [], previewSessions: [{ id: 's', title: 'private title' }], sessionIds: ['s'], ...more })

test('projects: last active first, Home last whatever its time, the active one marked', () => {
  const r = projectList({ projects: [node('__no_project__', 999, { isNoProject: true, label: 'Home' }), node('a', 100), node('b', 300), node('never', 0)], active_id: 'a' })
  assert.deepEqual(r.items.map(p => p.id), ['b', 'a', 'never', '__no_project__'])
  assert.deepEqual(r.items.filter(p => p.active).map(p => p.id), ['a'])
  assert.equal(r.items.at(-1).home, true)
  assert.equal(r.count, 3, 'Home is not a project')
})

test('projects: an empty Home bucket is left out', () => {
  assert.deepEqual(projectList({ projects: [node('__no_project__', 0, { isNoProject: true, sessionCount: 0 })] }), { items: [], count: 0 })
})

test('projects: no path, chat title or chat id leaves the answer; an auto project without a label does not show its id (a path)', () => {
  const [p] = projectList({ projects: [node('/Users/x/secret', 5, { isAuto: true, label: '' })] }).items
  assert.deepEqual(Object.keys(p).sort(), ['active', 'at', 'chats', 'color', 'cost', 'home', 'icon', 'id', 'label', 'tokens'])
  assert.equal(p.label, '')
})

test('projects: cost, tokens, time and count are null when Hermes gives none (0 is its "nothing known")', () => {
  const [a, b] = projectList({ projects: [node('a', 9, { totalCostUsd: 1.25, totalTokens: 7 }), { id: 'b' }] }).items
  assert.deepEqual([a.cost, a.tokens, a.at, a.chats], [1.25, 7, 9, 2])
  assert.deepEqual([b.cost, b.tokens, b.at, b.chats], [null, null, null, null])
  assert.equal(projectList({ projects: [node('c', 9, { totalCostUsd: 0, totalTokens: 0 })] }).items[0].cost, null)
})

test('projects: missing or odd answers do not throw; the icon is a codicon name or nothing', () => {
  assert.deepEqual(projectList(undefined), { items: [], count: 0 })
  assert.deepEqual(projectList({ projects: [null, 3] }), { items: [], count: 0 })
  const icon = i => projectList({ projects: [node('a', 1, { icon: i })] }).items[0].icon
  assert.equal(icon('rocket'), 'rocket'); assert.equal(icon('🚀'), null); assert.equal(icon('x" y'), null)
})

test('projects options: tokens and cost can be switched off, nothing else', () => {
  assert.deepEqual(sanitizeOptions('projects', { fields: ['cost', 'path'], range: '7d' }), { fields: ['cost'] })
})
