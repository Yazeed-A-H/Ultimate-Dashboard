// A gateway older than a method answers JSON-RPC -32601. The text decides only when the code was lost on the way (same rule as
// Hermes' own isMissingRpcMethod, apps/desktop/src/lib/gateway-rpc.ts).
const noMethod = e => (typeof e?.code === 'number' ? e.code === -32601 : /method not found|-32601|unknown method|no such method/i.test(String(e?.message || e)))

// The plugin's "not available" answer instead of an error for such a method; every other failure stays an error.
export const orUnavailable = p => p.catch(e => { if (noMethod(e)) return { available: false }; throw e })
