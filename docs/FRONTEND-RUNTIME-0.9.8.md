# Vundeka Frontend Runtime 0.9.8 — Resource-aware Async Components

## Purpose

This milestone hardens the asynchronous component lifecycle when the resource being loaded is selected by component props. It is an additive API: existing `createAsyncComponent(loader, options)` calls continue to work without configuration changes.

## Resource identity

Provide a synchronous `loadKey(props)` option when a change to a prop means the async component must load a different resource.

```js
import { createAsyncComponent, h } from "@vundeka/frontend";

const AccountPanel = createAsyncComponent(
  ({ signal, resourceKey }) => loadAccountPanel(resourceKey, { signal }),
  {
    loadKey: props => props.accountId,
    loading: ({ props }) => h("p", { role: "status" },
      "Loading account " + props.accountId
    ),
    error: ({ error, retry }) => h("button", {
      type: "button",
      onClick: retry
    }, "Retry: " + error.message)
  }
);
```

The loader receives `{ signal, props, attempt, resourceKey }`. The value of `resourceKey` is the return value of `loadKey(props)`, or `undefined` if no key function is configured.

## Lifecycle guarantees

- The current load is aborted when the component unmounts, retries, or its resource key changes.
- A resource-key change switches the component to its loading fallback and starts a new loader call.
- Late results from an obsolete loader are ignored, even if that loader does not honor its AbortSignal.
- Ordinary prop changes do not restart the loader while the key remains equal.
- Resource keys are compared with `Object.is`. Prefer stable strings, numbers or booleans; if using objects, return a memoized object reference.
- `loadKey` must be a synchronous function. Returning a Promise is rejected during render so the key cannot change asynchronously behind the renderer.

## Compatibility

When `loadKey` is omitted, the previous 0.9.7 behavior remains: one load per mounted async component instance and one new load per retry. This change does not add preloading, caching across component instances, concurrent rendering, SSR, hydration or server components.

## Tests

The regression suite covers resource-key changes, AbortSignal state, stale-result suppression, stable-key prop updates and invalid key declarations. The existing loading, retry, timeout, unmount cancellation, child deferral and error-boundary tests remain part of the same unit suite.

## Next hardening work

This feature is one step, not a production-readiness claim. Remaining work includes broader lifecycle stress tests, DOM commit rollback guarantees, cross-browser verification, type declarations, and direct integration with compiled `.vdk` components.
