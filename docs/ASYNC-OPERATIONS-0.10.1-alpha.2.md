# Vundeka Asynchronous Operations — 0.10.1-alpha.2

## Goal

Provide an application-level asynchronous operation primitive alongside the existing lazy-component loader. Component loading remains a rendering concern; this API models service calls, searches, saves and other application tasks.

## API

Import `createAsyncOperation` from `@vundeka/frontend` (or `./src/index.js` in a source checkout):

```js
const search = createAsyncOperation(async (query, { signal, attempt, previousData }) => {
  const response = await fetch("/api/search?q=" + encodeURIComponent(query), { signal });
  if (!response.ok) throw new Error("Search failed: " + response.status);
  return response.json();
}, { timeoutMs: 15000 });

const stop = search.subscribe(state => {
  // state.status: idle | pending | success | error | cancelled | disposed
  console.log(state.status, state.data, state.error);
}, { immediate: true });

const results = await search.run("compiler");
search.cancel("User cancelled");
search.reset();
stop();
search.dispose();
```

## Guarantees

- Each run receives an `AbortSignal`, a monotonically increasing attempt number and previous successful data.
- Starting a new run aborts the previous run. Only the latest run can publish a terminal state.
- Cancellation settles the returned promise with an `AbortError`; timeout settles it with a `TimeoutError` and publishes `error`.
- State transitions are observable through immutable snapshots and subscriptions.
- Failures are stored in the operation snapshot and rethrown to the caller.
- Reset aborts active work and restores configured initial data.
- Disposal aborts active work, publishes `disposed`, and releases subscribers.

## Working example and tests

Open `frontend/examples/async-operations/index.html` through a local static server. It demonstrates pending state, result publication and cancellation.

Run `npm test` from `frontend/`. The new `test/operations.test.js` covers success, error propagation, stale-response suppression, cancellation, timeout, reset, subscriber failures and disposal.

## Scope boundary

This increment does not add async transactions to `createStateScope.update()`, automatic loading props on every component, a network client or compiler-level `await` syntax. Those require separate language/runtime contracts.
