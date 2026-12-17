# WebSocket and dependency-aware HMR — 0.10.2-alpha.2

## Source dependency graph

The Node project compiler now returns `moduleGraph`, a deterministic object where each source file path maps to its direct local `.vdk` / `.paxi` imports. The graph includes the application entry and recursively resolved source modules. Standard-library, curated runtime and npm imports are not represented as local source edges.

The production build result and generated build marker retain `modules` and `moduleGraph`. The development server compares the previously successful graph with the newly compiled graph, builds a reverse dependency index, and finds every importer that depends transitively on a changed module.

For a source change that reaches the application entry, the server emits a `js-update` event containing `changedModules`, `affectedModules` and a graph version. Changes outside the active dependency graph do not force an unnecessary browser reload. CSS changes continue to update stylesheet links; HTML, configuration and other non-source changes trigger a full reload.

## WebSocket transport

The HMR endpoint is `/__vundeka/ws`. The browser client reconnects with bounded exponential backoff. The server validates the WebSocket version, upgrade headers and 16-byte handshake key, rejects non-loopback Host and Origin values, caps active clients, bounds frame and pending-write sizes, requires masked client frames, and handles close, ping and pong control frames. Client application messages are not accepted.

The previous `/__vundeka/events` SSE endpoint now returns HTTP 426 and advertises the WebSocket upgrade requirement.

## HMR update semantics and limits

JavaScript changes still rebuild the single application bundle and re-import its entry module. The dependency graph identifies invalidation scope and provides accurate metadata to the client, but this alpha does not execute isolated changed modules or promise state preservation for arbitrary framework constructs. The existing Vundeka frontend HMR state bridge continues to preserve supported declared app state. A failed update or incompatible runtime still falls back to a full page reload.

The WebSocket implementation is intentionally server-to-client for HMR notifications. The only accepted client frames are close, ping and pong. This is not a general-purpose application WebSocket API.

## Verification

The compiler module tests verify direct dependency edges and nested graphs. Development-server integration tests establish a real WebSocket connection, change a leaf dependency, and assert that both its direct importer and the application entry are included in the invalidation message. Additional tests cover retired SSE behavior and rejected remote Host/Origin upgrades.

Run `npm test` under Node.js 22 or newer.
