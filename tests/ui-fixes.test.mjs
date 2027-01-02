// Static guards for the dashboard page / cards fixes; the behaviour needs a real window.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FLAT } from '../src/ui/i18n.js'
import { fill } from '../src/state/format.js'

const ui = f => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/ui', f), 'utf8')
const [page, cards, parts, css, settings] = ['page.jsx', 'cards.jsx', 'parts.jsx', 'css.js', 'settings.jsx'].map(ui)

test('Arabic: pixel icons that Hermes mirrors are not flipped back', () => {
  assert.match(css, /^\.ht-flip \{ scale: none !important; \}$/m)
  assert.match(css, /^\[dir='rtl'\] \.ht-flip \{ transform: scaleX\(-1\); \}$/m)
})

test('Arabic: a cut title keeps its start: dir=auto and match-parent on the element with the ellipsis', () => {
  assert.match(cards, /<span className="ht-lv-t" dir="auto"[^>]*>\{name\}<\/span>/)
  assert.match(page, /<span className="ht-ql-l" dir="auto">\{label\(sc\)\}<\/span>/)
  assert.equal((settings.match(/<span className="ht-sc-l" dir="auto">/g) || []).length, 2)
  assert.match(settings, /<span className="ht-sc-l" dir=\{x\.builtIn \? undefined : 'auto'\}>/) // a built-in name follows the interface
  assert.match(css, /:is\(\.ht-lv-t, \.ht-ql-l, \.ht-sc-l\) \{ text-align: -webkit-match-parent; text-align: match-parent; \}/)
})

test('"Show" and "Hide" in the quiet line are underlined; a Spare quota warning is one run of text after its dot', () => {
  assert.match(css, /\.ht-qt \.ht-link \{ text-decoration: underline/)
  assert.match(ui('cards-more.jsx'), /<Tone tone="warn"><span><Auto>.*<\/span><\/Tone>/)
})

test('last check: one item on the spare weekly line, padded Health text, "…" after a cut prompt, empty Arabic fields start right', () => {
  assert.match(ui('cards-more.jsx'), /<p className="ht-us-l ht-us-v"><span><span><Auto>\{trUsage\(t, w\.label\)\}<\/Auto> · \{figures\(w\)\}<\/span><\/span><\/p>/)
  assert.match(cards, /<p className="ht-empty">\{h\.items\.length \? t\('hl\.count'/)
  assert.match(cards, /<p className="ht-empty">\{t\('hl\.unchecked'/)
  assert.match(settings, /draft\.length > 120 \? draft\.slice\(0, 120\) \+ '…' : draft/)
  assert.match(css, /\[dir='rtl'\] :is\(\.ht-dlg, \.ht-set\) input\[dir='auto'\]:placeholder-shown \{ direction: rtl; \}/)
})

test('view tab keys are ignored unless they come from a tab (⋯ menu bubbles through the tablist)', () => {
  assert.match(page, /const onKey = e => \{\s*if \(e\.target\.getAttribute\('role'\) !== 'tab'\) return/)
})

test('the page re-renders every 30 s through ctx (relative times, greeting, date)', () => {
  assert.match(page, /useEffect\(\(\) => R\.ctx\.setInterval\(tick, 30000\), \[\]\)/)
})

test('gallery resets its search on open, not on close', () => {
  assert.match(page, /useEffect\(\(\) => \{ if \(open\) \{ setQ\(''\); setSaid\(''\) \} \}, \[open\]\)/)
  assert.doesNotMatch(page, /onOpenChange=\{o => \{ if \(!o\) \{ \$dlg\.set\(null\); setQ/)
})

test('cron chip and sort share one tone; approvals show every row', () => {
  assert.equal((cards.match(/const cronTone =/g) || []).length, 1)
  assert.match(cards, /<Tone tone=\{cronTone\(j\)\}/)
  assert.match(cards, /<List items=\{d\} limit=\{Infinity\}/)
})

test('autosave passes auto=true and WarnField ignores an invalid debounced value', () => {
  assert.match(parts, /save\(v, true\)/)
  assert.match(page, /onSave=\{\(v, auto\) => \{[^}]*if \(!ok && auto\) return/)
})

test('every ht- class used in a literal className exists in the CSS', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/ui')
  const used = new Set()
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jsx'))) for (const m of ui(f).matchAll(/className="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (/^ht-[\w-]+$/.test(c)) used.add(c)
  assert.ok(used.size > 50, 'found the class names')
  assert.deepEqual([...used].filter(c => !new RegExp(`\\.${c}(?![\\w-])`).test(css)), [])
  assert.doesNotMatch(cards, /ht-kpi-s/)
})

test('the move-to-view menu hides a view that already holds the most instances', () => {
  assert.match(page, /!atCap\(v\.cards, c\.id\)\)\.map\(v => <DropdownMenuItem key=\{v\.id\} onSelect=\{\(\) => R\.store\.moveCardToView/)
})

test('smaller leftovers: no raw run.status fallback, no unused helpers, no void doc', () => {
  assert.doesNotMatch(cards, /t\('run\.status\.' \+ s\.status\) \|\|/)
  assert.doesNotMatch(page, /void doc/)
  assert.doesNotMatch(parts, /\bnf, n:/)
  assert.doesNotMatch(page, /useUsage/) // the provider list must not spawn `hermes usage`
})

// UI review fixes. Layout and focus need a real window; these keep the code that fixes them from being undone.
test('Next 7 days: frequent lines span the row, long names wrap, menu titles get the --ht-* vars', () => {
  assert.match(css, /\.ht-wk > \.ht-rw-m \{ grid-area: auto \/ 1 \/ auto \/ -1; \}/)
  assert.match(css, /\.ht-wk-r > :not\(time\) \{ min-inline-size: 0; overflow-wrap: anywhere; \}/)
  assert.match(css, /^\.ht, \.ht-dlg, \.ht-menu \{/m)
  assert.match(page, /<DropdownMenuContent align="start" className="ht-menu">/)
  assert.doesNotMatch(page, /<p className="ht-sub-t"/) // a <p> inside role=menu
})

test('SaveInput does not write the store\'s trimmed value back over a typed trailing space', () => {
  assert.match(parts, /const keep = next => cur => \(cur\.trim\(\) === next \? cur : next\)/)
  assert.match(parts, /useEffect\(\(\) => setV\(keep\(saved\)\), \[saved\]\)/)
  assert.match(parts, /if \(auto\) \{ if \(typeof r === 'string'\) setV\(keep\(r\)\) \}/) // an onSave that returns the trimmed text (card title, view name) goes the same way
})

test('Job result re-measures "Show more" when the card resizes', () => {
  assert.match(cards, /new ResizeObserver\(measure\)/)
  assert.match(cards, /typeof ResizeObserver === 'undefined'/)
  assert.match(cards, /return \(\) => ro\.disconnect\(\)/)
})

test('every SegmentedControl sits in a named group, and nothing passes it a dead aria-label', () => {
  let n = 0
  for (const s of [page, cards, settings]) {
    for (const m of s.matchAll(/<SegmentedControl/g)) { n++; assert.match(s.slice(Math.max(0, m.index - 140), m.index), /<div role="group" aria-label(ledby)?=[^>]*>$/) }
  }
  assert.equal(n, 6)
  assert.doesNotMatch(cards, /<SegmentedControl[^>]*aria-label/)
})

test('Rename, Card settings and a deleted Settings view give focus back', () => {
  assert.equal((page.match(/onCloseAutoFocus=\{focusBack\}/g) || []).length, 2)
  assert.match(page, /data-ht-cm=\{c\.id\}/) // the ⋯ trigger Card settings returns to
  assert.match(settings, /<Confirm open=\{!!ask\} back=\{\(\) => back\.current\?\.\(\)\}/)
  assert.match(settings, /b\.isConnected \? null : ol\.querySelector\('input'\)/)
  assert.match(settings, /className="ht-dlg ht-dlg-form" onCloseAutoFocus=\{focusBack\}/) // the shortcut dialog
})

test('a11y wording: current-chat shortcut label, Health link names, one name per +N more, group not toolbar', () => {
  assert.match(page, /t\(sc\.target === 'current' \? 'ql\.launchCurrentL' : 'ql\.launchL'/)
  assert.match(cards, /aria-label=\{t\('hl\.openL', \{ name: nm\(i\) \}\)\}/)
  assert.doesNotMatch(parts, /aria-expanded=\{expanded\}/) // the name already flips to "Show less"
  assert.doesNotMatch(cards, /aria-expanded/) // same for Job result's Show more
  assert.doesNotMatch(page, /role="toolbar"/)
  for (const k of ['ql.launchCurrentL', 'hl.openL', 'cron.day']) for (const l of ['en', 'ar']) assert.equal(typeof FLAT[l][k], 'string', `${l} ${k}`)
})

test('job result links: the click goes through ctx.os.openExternal and falls back on its false, never through the raw bridge', () => {
  assert.doesNotMatch(cards, /window\.hermesDesktop/)
  assert.match(cards, /os\.openExternal\(u\)\.then\(ok => ok \|\| window\.open\(u, '_blank', 'noopener,noreferrer'\)\)/)
})

test('sub-headings are h3 under the h2 card titles; the day label separator comes from i18n', () => {
  assert.doesNotMatch(cards, /<p className="ht-sub-t"/)
  assert.equal((cards.match(/<h3 className="ht-sub-t">/g) || []).length, 8)
  assert.match(page, /<h2 className="ht-card-t"/)
  assert.match(cards, /t\('cron\.day', \{ rel:/)
  assert.doesNotMatch(cards, /\+ ', '/)
  assert.equal(FLAT.en['cron.day'], '{rel}, {date}')
  assert.equal(FLAT.ar['cron.day'], '{rel}، {date}') // Arabic comma
})

// v0.6, seen in the redesigned Hermes: the settings sub-pages had no link anywhere, and the empty Quick launch box was left to right in Arabic.
test('General links to every settings sub-page it registers, each link named exactly like the page', () => {
  const index = ui('index.jsx'), general = settings.split('export function General()')[1].split('\n}\n')[0]
  const pages = [...index.matchAll(/\{ id: '([\w-]+)', title: t\('(s\.\w+)'\)/g)].map(m => [m[1], m[2]])
  assert.equal(pages.length, 3)
  assert.deepEqual([...settings.matchAll(/\['([\w-]+)', '(s\.\w+)'\]/g)].map(m => [m[1], m[2]]), pages)
  assert.match(general, /SUBPAGES\.map\(\(\[id, key\]\) => <button key=\{id\} type="button" className="ht-row-link" onClick=\{\(\) => host\.navigate\(settingsHref\(id\)\)\}><span>\{t\(key\)\}<\/span><Icon name="chevron-right"/)
})

test('an empty Quick launch box follows the page direction; typed text decides for itself', () => {
  assert.match(page, /className="ht-textarea ht-ql-in" rows=\{2\} dir=\{extra\.trim\(\) \? 'auto' : menuDir\(\)\}/)
})

test('no UI file prints a raw query error', () => {
  for (const [n, s] of [['settings', settings], ['cards', cards], ['parts', parts]]) assert.doesNotMatch(s, /String\(\w+\.error\.message/, n)
  assert.match(settings, /errText\(cron\.error\)/)
})

// v0.5.0 UI notes: settings text, Approvals row wrap, menu direction in RTL.
test('the notify setting promises approvals only while the clarify.request handler sends no notification', () => {
  const index = ui('index.jsx')
  const clarify = index.match(/ctx\.onEvent\('clarify\.request', ev => \{[\s\S]*?\n {4}\}\)/)
  assert.ok(clarify, 'found the clarify.request handler')
  assert.doesNotMatch(clarify[0], /notify/) // if questions start to notify, this text may mention them again
  assert.doesNotMatch(FLAT.en['s.notifyD'], /question/i)
  assert.doesNotMatch(FLAT.ar['s.notifyD'], /سؤال/)
  assert.match(FLAT.en['s.notifyD'], /approval/)
  assert.match(FLAT.ar['s.notifyD'], /موافقت/)
})

test('an approval row wraps: the command keeps 20rem and the buttons drop to their own line', () => {
  assert.match(cards.split('function ApprovalRow(')[1].split('\n}\n')[0], /<li className="ht-row ht-ap-row">/)
  assert.match(css, /^\.ht-ap-row \{ display: flex; flex-wrap: wrap; \}$/m)
  assert.match(css, /^\.ht-ap-row > \.ht-rw \{ flex: 1 1 20rem; \}$/m)
  assert.ok(css.indexOf('.ht-ap-row {') > css.indexOf('.ht-row {'), 'comes after .ht-row so its display wins')
})

test('Live tasks: the lanes scroll inside the card, with a cap for each size the card offers, reachable from the keyboard', () => {
  const live = cards.split('export function Live()')[1].split('\n}\n')[0]
  assert.match(live, /<div className="ht-lv" data-size=\{size\} tabIndex=\{0\} role="region" aria-label=\{t\('card\.live'\)\}>/)
  assert.match(css, /^\.ht-lv \{ max-block-size: 22rem; overflow-y: auto; /m) // l
  assert.match(css, /^\.ht-lv\[data-size='xl'\] \{ max-block-size: 32rem; \}$/m)
  assert.match(css, /^\.ht-lv:focus-visible \{ outline-offset: -2px; \}$/m) // the card clips an outer ring
})

test('every page DropdownMenu gets the page direction from one shared helper; the model picker keeps the host default', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/ui')
  const all = fs.readdirSync(dir).filter(f => /\.jsx?$/.test(f)).flatMap(f =>
    [...ui(f).matchAll(/<DropdownMenu(?=[\s>])(?:[^>]|=>)*>/g)].map(m => ({ f, line: ui(f).slice(0, m.index).split('\n').length, tag: m[0] })))
  // The settings model picker wraps Hermes' ModelCatalogMenu, which opens a submenu with a hard-coded ArrowRight: dir="rtl" there makes the submenu unreachable from the keyboard.
  const picker = all.filter(r => r.f === 'settings.jsx')
  assert.equal(picker.length, 1, `model picker menus: ${picker.length}`)
  assert.doesNotMatch(picker[0].tag, /\bdir=/, `${picker[0].f}:${picker[0].line} ${picker[0].tag}`)
  const roots = all.filter(r => r.f !== 'settings.jsx')
  assert.ok(roots.length >= 3, `found ${roots.length}`) // card menu, view-tab menu, Quick launch More
  for (const r of roots) assert.match(r.tag, /\bdir=\{menuDir\(\)\}/, `${r.f}:${r.line} ${r.tag}`)
  assert.match(ui('runtime.js'), /^export const menuDir = \(\) => \(isRtl\(\) \? 'rtl' : 'ltr'\)$/m)
  for (const f of new Set(roots.map(r => r.f))) {
    assert.doesNotMatch(ui(f), /const menuDir =/, `${f} defines its own menuDir`)
    assert.match(ui(f), /import \{[^}]*\bmenuDir\b[^}]*\} from '\.\/runtime\.js'/, `${f} imports menuDir`)
  }
})

// The host's ctx.i18n.t does not fill {placeholders}; R.t (runtime.js) runs the result through fill().
test('the new-approval toast shows the description, never a raw {text}', () => {
  const index = ui('index.jsx')
  const handler = index.match(/ctx\.onEvent\('approval\.request', ev => \{[\s\S]*?\n {4}\}\)/)
  assert.ok(handler, 'found the approval.request handler')
  const call = handler[0].match(/host\.notify\(\{[^\n]*\}\)/)
  assert.ok(call, 'found the host.notify call')
  // Runs that one line of the repo's own index.jsx against stubs (no outside input), so the test follows the real call.
  for (const lang of ['en', 'ar']) {
    const sent = []
    const hostT = k => FLAT[lang][k] // like the host: the template comes back unfilled
    const ctx = { i18n: { t: hostT } }
    const R = { t: (k, v) => fill(hostT(k, v || {}), v) } // same as start() in runtime.js
    const host = { notify: m => sent.push(m.message) }
    new Function('host', 'ctx', 'R', 'text', call[0])(host, ctx, R, 'rm -rf dist/')
    new Function('host', 'ctx', 'R', 'text', call[0])(host, ctx, R, '')
    assert.equal(sent.length, 2)
    assert.match(sent[0], /rm -rf dist\//, lang)
    assert.doesNotMatch(sent[0], /\{text\}/, lang)
    assert.equal(sent[0], FLAT[lang]['ap.newT'].replace('{text}', '\u2068rm -rf dist/\u2069'))
    assert.equal(sent[1], FLAT[lang]['ap.new'])
  }
})
