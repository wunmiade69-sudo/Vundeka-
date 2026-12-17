# Vundeka 0.10.2-alpha.4 — SSR, Hydration and Incremental Parsing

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

Parsing is incremental, and the compiler now also caches the successful whole-program analysis/code-generation result using a SHA-256 fingerprint of the fully linked program, compiler ABI and code-generation options. An unchanged graph can skip semantic analysis and code generation entirely. Any transitive source or compiler-option change invalidates this whole-program entry. This is a safe no-change fast path, not yet per-module code-generation reuse: after a source change, the current compiler still resolves/links the graph, runs analysis and regenerates the full application output. The dev server skips isolated builds for VDK/PAXI changes outside the active graph.

## HMR boundary
HMR remains dependency-graph-aware and WebSocket-based, with state-aware application replacement at the generated app-entry boundary. It still re-imports the generated application entry. It is **not** component-level hot replacement and does not claim Vite-equivalent module execution or component-boundary state preservation.

## Remaining work
Streaming SSR, route/data-loader integration, automatic application-store rehydration, per-module code generation/linking, a persistent compiler daemon and component-level HMR remain outstanding.


## Async SSR and hydration consistency

`renderToStringAsync(vnode, options?)` awaits components created with `createAsyncComponent()`. Loaders receive `{ signal, props, attempt, resourceKey }`. A component's `timeoutMs` overrides the SSR-wide `asyncTimeoutMs` (default 15 seconds; use `0` to disable the SSR-wide timeout). Configured component error fallbacks are rendered on failure; otherwise the error propagates to the nearest `ErrorBoundary`. SSR does not execute effects. Async child traversal is sequential to preserve deterministic hook identity and error-boundary rollback. `renderToString()` remains synchronous and renders the loading fallback without invoking a lazy loader. Arbitrary async component functions are rejected; use `createAsyncComponent()` for explicit loading and cancellation semantics.

Hydration now reports text, attribute, missing-child, unexpected-child and node-type mismatches below a compatible root. The renderer repairs these differences transactionally and reports a bounded immutable mismatch summary through `onHydrationMismatch`. `wasHydrated` remains true when the compatible root node was reused, while `hydrationStatus` becomes `recovered` when any nested mismatch required repair. The callback runs only after the DOM/runtime commit succeeds.


### Whole-program cache behavior

The compiler cache stores only successful generated output and diagnostics, never a mutable AST. Cache entries are bounded to 32 MiB, project-local, content-addressed, versioned and atomically written. A cache miss always runs the normal compiler and remains authoritative. Cache corruption, stale ABI, unsupported serialization or oversized entries fall back to a normal compile. `incremental.programCacheHits` and `incremental.programCacheMisses` expose this stage separately from parser-cache counters. Module-level analysis and code-generation reuse remains the next incremental compiler stage.


## Dependency-aware incremental compilation and per-module code generation

Each resolved local Vundeka module now has a content-addressed generated-declaration artifact. Its fingerprint includes linked declarations, compiler ABI and code-generation options, plus recursively computed fingerprints for local dependencies. A changed module invalidates its own artifact and its transitive dependants; unrelated module artifacts remain reusable. The entry application and page table remain project-level output. Semantic analysis and linking still run against the complete current graph on a whole-program cache miss.

Artifacts are project-local, bounded, validated and atomically written. Corrupt or stale entries fall back to normal generation. `incremental.moduleCodegenHits` and `incremental.moduleCodegenMisses` expose reuse. Regression tests verify dependency invalidation and exact equality with a cache-free clean build. HMR remains application-entry replacement, not component-level replacement.
