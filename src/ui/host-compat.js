// SDK exports newer than requires_hermes (0.23.0). The host serves `@hermes/plugin-sdk` as a real ES module that exports
// exactly the names it has, so a NAMED import of a missing one stops the whole bundle from loading. These are read off the
// namespace instead (undefined on an older host), with the plugin's own code as the fallback.
import * as sdk from '@hermes/plugin-sdk'

// A proxy's HTML error page reads as one short sentence; every other error keeps its own text.
export const errText = e => sdk.errorPageText?.(e) ?? String(e?.message || e)

// The host's selector also matches the wrapper of a tooltip, which takes no keys. Radix puts role="tooltip" on the wrapper's content or, with an aria-label, on a child of it.
const isTip = e => { const c = e.firstElementChild; return !!c && [c, ...c.children].some(x => x.getAttribute('role') === 'tooltip') }
const overlayOpen = () => !!sdk.OVERLAY_SURFACE_SELECTOR && [...document.querySelectorAll(sdk.OVERLAY_SURFACE_SELECTOR)].some(e => !isTip(e))

// A page-level key belongs to someone else: the user types in a field, or a dialog/menu/list is open above the page.
export const pageKeysOff = target => !!(target?.closest?.('input, textarea, [contenteditable="true"]') || sdk.isEditableTarget?.(target) || overlayOpen())

// Where the status-bar chip goes; undefined on a host without that area. The typed helper `@hermes/plugin-sdk/status` does the same registration, but the subpath exists only from 1.1.
export const STATUS_AREA = sdk.STATUSBAR_AREAS?.right

// Classic or redesigned shell: Hermes 1.0+ marks the redesign on <html data-shell="portal">; the SDK has no event for a switch. Returns the disposer.
export function onShellChange(fn) {
  const o = new MutationObserver(fn)
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-shell'] })
  return () => o.disconnect()
}
// The side panel beside a chat (openWorkspace with surface 'tool-panel') came with the redesigned shell in 1.0. Classic, and every older host,
// ignores the surface and opens a second tab in the main area, which is only the page again: there it is not offered.
export const hasPanel = () => typeof sdk.host.openWorkspace === 'function' && document.documentElement.dataset?.shell === 'portal'
