# Vundeka 0.10.2-alpha.3 — SSR, Hydration and Incremental Parsing

## Server rendering
The synchronous `renderToString(vnode)` API remains the HTML renderer. It escapes text and attributes, omits event handlers, avoids running effects and rejects unsafe URL/CSS/raw-HTML inputs. HTTP request handling, routing, streaming and server data loading remain responsibilities of the host server.

### Safe initial-data transfer
The frontend runtime exports `serializeHydrationData(value)`, `deserializeHydrationData(serialized)` and `renderHydrationScript(value, id?)`. The data contract accepts finite numbers, strings, booleans, null, dense arrays and plain objects. It rejects cycles, accessors, symbol keys, prototype-sensitive keys, unsupported values, nesting beyond 64 levels and payloads over 1 MiB. HTML-significant characters are escaped so data cannot terminate its containing script element.

```js
import { renderToString, renderHydrationScript, deserializeHydrationData } from "@vundeka/frontend";
const initialData = { user: { id: "u-1", name: "Ada" }, unread: 3 };
const shell = `<div id="app">${renderToString(tree)}</div>` + renderHydrationScript(initialData);
const data = deserializeHydrationData(document.querySelector("#__vundeka_hydration").textContent);
```

Applications must still supply compatible initial props/state on both sides. This transfers explicit JSON data; arbitrary stores, hooks, closures and server objects are not automatically serialized.

## Client hydration
`createDOMRenderer({ onHydrationMismatch }).hydrate(...)` exposes `wasHydrated`, `hydrationStatus` (`hydrated`, `recovered` or `mounted`), immutable `hydrationMismatch` details and the `onHydrationMismatch(info)` callback. Empty roots, multiple root nodes and incompatible root types are reported and recovered with a client render. Compatible roots still use transactional DOM reconciliation, preserving identity, event activation, focus and user-edited form values.

## Incremental project compilation
Production and development build workers persist parser output at `.vundeka/cache/compiler`. Entries are keyed by module identity and parser ABI and validated against a SHA-256 digest of source plus parser options. Changed source files are reparsed; unchanged parsed syntax trees can be reused across isolated build workers. Cache storage is project-local, bounded, atomically written and best-effort. Corrupt or stale entries fall back to parsing.

Only parsing is incremental in this alpha. Every relevant build still resolves and links the current dependency graph, runs semantic analysis and regenerates application output. The dev server skips isolated builds for VDK/PAXI changes outside the active graph.

## HMR boundary
HMR remains dependency-graph-aware and WebSocket-based, with state-aware application replacement at the generated app-entry boundary. It still re-imports the generated application entry. It is **not** component-level hot replacement and does not claim Vite-equivalent module execution or component-boundary state preservation.

## Remaining work
Streaming SSR, route/data-loader integration, automatic application-store rehydration, per-module code generation/linking, a persistent compiler daemon and component-level HMR remain outstanding.
