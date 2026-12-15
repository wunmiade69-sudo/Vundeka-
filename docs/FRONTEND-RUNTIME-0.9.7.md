# Vundeka Frontend Runtime 0.9.7 — Async Components and Error Recovery

## Overview

Vundeka 0.9.7 extends the 0.9.6 component runtime with lazy asynchronous components and render error boundaries. Both features use the same keyed virtual DOM, component instances and effect lifecycle.

## Async components

Use `createAsyncComponent(loader, options)` to define a lazy component.

The loader receives:

- `signal`: an AbortSignal that is aborted when the component unmounts, retries, or its active load is replaced.
- `props`: the props supplied to the async component.
- `attempt`: a zero-based attempt count. Retry increments this value.
- `resourceKey`: the synchronous value returned by `options.loadKey(props)`, or `undefined` when no load key is configured.

The loader may resolve directly to a function component or to a module object whose `default` (or `component`) property is a function component.

```js
import {
  createAsyncComponent, h, createDOMRenderer
} from "@vundeka/frontend";

const ReportsPanel = createAsyncComponent(
  ({ signal }) => import("./ReportsPanel.js"),
  {
    timeoutMs: 15000,
    loading: h("p", { role: "status" }, "Loading reports…"),
    error: ({ error, retry }) => h("section", { role: "alert" },
      h("p", {}, error.message),
      h("button", { type: "button", onClick: retry }, "Try again")
    )
  }
);

function App() {
  return h("main", {}, h(ReportsPanel, {}));
}

const view = createDOMRenderer().mount({
  component: App,
  root: document.querySelector("#app")
});
```

The default loading UI is a polite status message. The default error UI is an alert. A custom `loading` or `error` option may be a VNode, DOM node, text value, or callback that returns one of those values. The error callback receives `{ error, retry, props, attempt }`; the loading callback receives `{ props, attempt, retry }`.

A positive `timeoutMs` (or `timeout`) fails the load after the configured number of milliseconds. It must be between 1 and 600000 milliseconds; zero disables the timeout. When the load succeeds, the loaded component receives the original props and children. Vundeka virtual-node children remain uninstantiated while the loading or error fallback is visible; they are only rendered after the module resolves. This prevents child effects from running against detached DOM. Explicit DOM-node children are forwarded as opaque nodes, not parsed as HTML.

### Cancellation

The runtime aborts the loader when the async component unmounts or when a retry replaces an earlier attempt. Late results are ignored. Loaders should observe the supplied signal and pass it to `fetch` or other cancellable APIs. Vundeka cannot force-stop arbitrary work that ignores AbortSignal.

A loader is invoked once per mounted async component instance and once per retry by default. Changing ordinary props does not automatically restart loading. When the requested resource depends on a prop, supply a synchronous `loadKey(props)` option that returns a stable resource identity. A change to that value aborts the previous request, shows the loading fallback, and starts a new request; late results from the previous request are ignored. Keys are compared with `Object.is`, so use a stable primitive or a memoized object reference. The loader receives the current value as `resourceKey`.

## Render error boundaries

Wrap a subtree with `ErrorBoundary` to catch synchronous errors raised while rendering descendant VNodes and function components.

```js
import { ErrorBoundary, h } from "@vundeka/frontend";

function DashboardRegion() {
  return h(ErrorBoundary, {
    fallback: ({ error, reset }) => h("section", { role: "alert" },
      h("p", {}, "The dashboard section failed: " + error.message),
      h("button", { type: "button", onClick: reset }, "Retry section")
    ),
    resetKey: accountId,
    onReset() {
      // Optional application-level reset action.
    }
  }, h(DashboardPanel, { accountId }));
}
```

The fallback callback receives `{ error, reset, resetKey }`. It may return a VNode, DOM node, text or null. Boundary state is owned by each mounted renderer instance, so multiple applications using the same renderer factory cannot leak errors into each other. When a boundary catches an error, the renderer rolls back the component-instance draft for that subtree, preserves the previously committed outer tree, and commits the fallback. The error is reported through the renderer's `onError(error, context)` callback with phase `boundary-render`.

Call `reset()` from a user interaction to clear the cached boundary error and retry rendering. Changing `resetKey` also clears the prior error and retries on the next render. The optional `onReset` callback runs after a successful explicit reset request.

## Limits and failure model

- Error boundaries catch synchronous errors thrown while rendering descendants. They do not catch event-handler errors, arbitrary timer callbacks, rejected promises from unrelated work, or errors thrown later inside an effect.
- Async loader failures are handled by `createAsyncComponent` and its error fallback, not by a render error boundary.
- The renderer is still synchronous and client-side. This release does not add Suspense scheduling, concurrent rendering, streaming SSR, server components or hydration.
- A boundary is not a security boundary; authorization and data validation remain application/backend responsibilities.

## Verification

0.9.7 adds unit tests for loading/success, error/retry, cancellation, timeout, boundary fallback, reset and rollback of failed subtree instances, plus a Playwright Chromium test covering real browser loading, retry, DOM child forwarding and boundary recovery.
