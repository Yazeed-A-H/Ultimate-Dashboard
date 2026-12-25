const some = v => (Number.isFinite(v) && v > 0 ? v : null) // Hermes sends 0 when it knows nothing (no priced chat, no chat yet)

// projects.tree answer -> what the card shows: last active first, the bucket of chats without a project ("Home" in Hermes) last, and
// left out when empty. The rest of the answer (paths, chat titles and ids) is dropped here. `id` is a path for auto projects: never show it.
export function projectList(r) {
  const items = (Array.isArray(r?.projects) ? r.projects : []).filter(p => p && typeof p === 'object' && !(p.isNoProject && !p.sessionCount))
    .map(p => ({ id: String(p.id ?? ''), label: typeof p.label === 'string' ? p.label : '', color: typeof p.color === 'string' ? p.color : null, icon: /^[a-z][a-z0-9-]*$/.test(p.icon || '') ? p.icon : null,
      home: p.isNoProject === true, active: !!r.active_id && p.id === r.active_id, chats: Number.isFinite(p.sessionCount) ? p.sessionCount : null, at: some(p.lastActive), tokens: some(p.totalTokens), cost: some(p.totalCostUsd) }))
    .sort((a, b) => a.home - b.home || (b.at || 0) - (a.at || 0))
  return { items, count: items.filter(p => !p.home).length }
}
