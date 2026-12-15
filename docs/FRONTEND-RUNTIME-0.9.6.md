# Vundeka Frontend Runtime 0.9.6 — Component Runtime

## Status

This document describes the 0.9.6 component instance and hook runtime in the source-first `frontend/` package. It is separate from the historical 0.8.x compiler source chain.

## Component instances

`createDOMRenderer()` creates a component runtime alongside the keyed DOM reconciler. The root component and nested function components receive stable runtime identities derived from their tree positions and explicit VNode keys.

A keyed child retains its component instance when its siblings move. Removing a component disposes its effects. Replacing a component with a different component type at the same position creates a fresh instance.

## Public hooks

Import hooks from `@vundeka/frontend` or the `@vundeka/frontend/hooks` subpath.

- `useState(initialValue)` returns a state value and setter. Initializer functions run once per component instance. Functional updates receive the latest committed value.
- `useEffect(effect, dependencies)` runs after the DOM commit. A returned cleanup runs before the effect is replaced and when the component unmounts. Omitting dependencies runs the effect after every successful commit.
- `useMemo(factory, dependencies)` memoizes a result while dependencies remain equal by `Object.is`.
- `useCallback(callback, dependencies)` memoizes a callback using the same dependency rules.
- `useRef(initialValue)` returns a stable object with a mutable `current` property.
- `createContext(defaultValue)` creates a context with a `Provider`; `useContext(context)` reads the nearest provider value or the default.

Example:

```js
import { createDOMRenderer, h, useEffect, useState } from "@vundeka/frontend";

function Counter() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    document.title = "Count: " + count;
    return () => {
      // Release resources associated with this count.
    };
  }, [count]);

  return h("button", {
    type: "button",
    onClick: () => setCount(value => value + 1)
  }, "Count: " + count);
}

const renderer = createDOMRenderer({ document });
const view = renderer.mount({
  component: Counter,
  root: document.querySelector("#app")
});

// In tests, wait for queued state updates.
await view.flush();
```

## Scheduling and correctness

State updates are applied immediately to the component's committed state and DOM work is queued in a microtask. Multiple updates before that render are batched. Updates requested by effects during a commit schedule a follow-up pass. `view.flush()` waits until the queued passes have drained.

Rendering is staged. Hook state and effect subscriptions become committed only after the renderer has successfully reconciled the desired DOM tree. A failed render leaves the previous mounted component instances and DOM view in place.

Hook calls must be unconditional and must keep the same order on every render of a component. Calling a hook outside a component render, changing hook order, or updating state during render throws a descriptive error. Hook state is local to the renderer instance; it is not a replacement for the application state stores in `state.js`.

## Lifecycle and cleanup

Effects run after the DOM has been attached or reconciled. When dependencies change, the previous cleanup runs before the next effect setup. When a component disappears, all its effect cleanups run in reverse hook order. Renderer disposal releases every remaining component effect.

Effects should return cleanup functions synchronously. An effect may start asynchronous work and handle its own cancellation, but an asynchronous return value is not treated as a cleanup function. Rejected effect promises are reported through the renderer's `onError(error, context)` callback.

## Context

```js
import { createContext, h, useContext } from "@vundeka/frontend";

const Locale = createContext("en");

function Greeting() {
  return h("p", {}, "Locale: " + useContext(Locale));
}

function App() {
  return h(Locale.Provider, { value: "yo" }, h(Greeting, {}));
}
```

Providers are renderer primitives and do not create wrapper elements with visible layout.

## Verification

The release includes focused unit coverage for state batching, effects and cleanup, keyed component identity, context, memoization, refs, hook-order validation, safe failed renders and updates after unmount. The Playwright Chromium suite continues to verify real-browser integration.
