// Pure helpers for the Machine sparklines. A buffer is an array of [at, value] pairs, oldest first; `at` is the gateway's clock in seconds.
const MAX_AGE = 6 * 3600 // 60 samples at the slowest refresh (5 min) span 5 h, so only gaps are cut
export const pushSample = (buf, at, v, max = 60) =>
  !Number.isFinite(at) || !Number.isFinite(v) || (buf.length && at <= buf[buf.length - 1][0]) ? buf : [...buf.filter(s => at - s[0] <= MAX_AGE), [at, v]].slice(-max)

// The stored history ({ host, cpu, mem }) back after a reload. Untrusted: anything malformed, out of order or not older than `at` is dropped, and so is
// another machine's history (this device can switch gateways).
export function restoreHistory(raw, host, at) {
  const ok = rows => (raw?.host === host && Array.isArray(rows) ? rows : []).reduce((buf, s) => (Array.isArray(s) && s.length === 2 && s[0] < at && s[1] >= 0 && s[1] <= 100 ? pushSample(buf, s[0], s[1]) : buf), [])
  return { host, cpu: ok(raw?.cpu), mem: ok(raw?.mem) }
}

// Fixed 0-100 scale so a flat 5% line stays low. Values are numbers; fewer than 2 gives ''.
export const sparkPoints = (values, w, h) => values.length < 2 ? '' : values.map((v, i) => `${+(i / (values.length - 1) * w).toFixed(1)},${+(h - Math.max(0, Math.min(100, v)) / 100 * h).toFixed(1)}`).join(' ')
