# Vundeka Runtime Error Propagation — 0.10.1-alpha.3

## Goal

Close a runtime error-reporting gap between the Vundeka renderer and application code. Renderer-managed event handlers should use the same renderer `onError(error, context)` reporting channel as render and component-effect failures.

## API

Pass an `onError` callback when creating the DOM renderer:

```js
import { createDOMRenderer, h } from "@vundeka/frontend";

function App() {
  return h("button", {
    onClick: async () => {
      await saveProfile();
    }
  }, "Save");
}

const view = createDOMRenderer({
  onError(error, context) {
    if (context.phase === "event-handler") {
      console.error("UI event failed:", context.eventType, error);
    }
  }
}).mount({
  root: document.querySelector("#app"),
  component: App
});
```

## Behavior

- Synchronous exceptions from renderer-managed DOM event handlers are reported to `onError`.
- If a managed event handler returns a promise or thenable, its rejection is reported to `onError`.
- The callback receives `{ phase: "event-handler", eventType, component }`.
- Errors thrown by the application's `onError` callback are isolated and do not re-enter event dispatch.
- Event wrappers are cached by original handler and event type, preserving listener identity across ordinary rerenders.
- Vundeka's managed listeners include VNode event props and UI-library listeners registered through the internal event-binding helper.

## Error-boundary boundary

Event handlers run after rendering has committed. They are therefore not descendant render failures and are not caught by `ErrorBoundary`. Use the renderer's `onError` callback for event failures. Error boundaries continue to provide fallback and reset behavior for synchronous render-time errors.

## Deliberate limits

- Native event listeners registered directly with `element.addEventListener()` are not tracked by Vundeka and are not wrapped.
- This increment does not add global browser `error` or `unhandledrejection` listeners.
- It does not change application-level `createAsyncOperation()` semantics, state-store errors, error-boundary behavior, or the compiler's diagnostic model.
- The callback is a reporting channel; it does not automatically retry failed handlers or cancel application requests.

## Verification

- Unit regression tests cover synchronous VNode-handler exceptions, rejected promises from Vundeka UI helpers, and stable handler identity through rerenders.
- A Chromium integration test exercises both synchronous and asynchronous failures through real browser clicks.
- Run `npm run check`, `npm test`, and `npm run test:browser` from `frontend/`.
