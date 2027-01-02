// SDK exports newer than Hermes 0.23.0, all present from requires_hermes (1.1.0). The host serves `@hermes/plugin-sdk` as a
// real ES module that exports exactly the names it has, so a NAMED import of a missing one stops the whole bundle from loading.
// They are still read off the namespace (undefined on an older host), with the plugin's own code as the fallback.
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

// Classic or redesigned shell. A host without the hook has only Classic.
export const usePortalShell = sdk.usePortalShell ?? (() => false)
// Only the redesigned shell has a side panel beside the chat. Classic opens openWorkspace's 'tool-panel' as a second tab in the main area, which is
// only the page again: where there is no side panel, only the ordinary page is offered.
export const useHasPanel = () => usePortalShell() && typeof sdk.host.openWorkspace === 'function'
