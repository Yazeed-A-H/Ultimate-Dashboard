// Spare quota: the part of a plan about to go unused, and the model a big task opens on. Pure.
import { burn } from './burn.js'
import { WARN } from './format.js'

export const SPARE = { days: 3, pct: 20 }

// The weekly window of the whole account; the length of any other label is not known.
const isAccountWeek = w => /^(current week|weekly)$/i.test(w.label) && w.scope !== 'model'
// `Opus week`, `Fable week`: caps one model family only.
const isModelCap = w => w.scope === 'model' || (/\bweek$/i.test(w.label) && !/^(current|this) week$/i.test(w.label))

// One provider row of useUsage() -> null | { left: percent that would go unused, w: the weekly window, tight: other windows near their limit }.
export function spareOf(u, now = Date.now()) {
  if (u.staleAt) return null
  const windows = u.windows || []
  const w = windows.filter(isAccountWeek).sort((a, b) => b.used_percent - a.used_percent)[0]
  const end = Date.parse(w?.resets_at)
  if (!(end > now && end - now <= SPARE.days * 864e5)) return null
  const pace = w.used_percent === 0 ? { state: 'ok', endPct: 0 } : burn(w, now) // burn has no answer for "nothing used"
  if (pace?.state !== 'ok') return null
  const left = Math.round(100 - pace.endPct), others = windows.filter(x => x !== w)
  // A full cap that outlasts the week (a month, or no reset time) takes the rest with it.
  if (left < SPARE.pct || others.some(x => x.used_percent >= 100 && !isModelCap(x) && !(Date.parse(x.resets_at) < end))) return null
  return { left, w, tight: others.filter(x => x.used_percent >= WARN.def) }
}

// The task's own model, else the plugin's default, else the profile's default as model.options answers it. The provider
// goes with its own model only. The click and the row's note both read this, so they cannot disagree.
export function taskModel(sc, defaultModel, options) {
  const own = [sc, defaultModel].find(x => x?.model), m = own || (options?.model ? options : null)
  if (!m) return null
  // The config may name the profile's provider by an alias or without `custom:`; its current row has the slug.
  const provider = (!own && options.providers?.find(p => p.is_current)?.slug) || m.provider
  return { model: m.model, provider: provider && provider !== 'auto' ? provider : null }
}

// The row of model.options to name on a task: its provider has nothing to spare while another one does. A name not on the list says nothing.
export const otherProvider = (m, spare, providers) => (spare.length && !spare.includes(m?.provider) && providers?.find(p => p.slug === m?.provider)) || null
