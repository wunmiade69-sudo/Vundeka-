# Component State Hooks — Vundeka 0.10.1-alpha.4

## Purpose

Connect function components directly to an application or route-view state scope. Components can read a selected store value, access the underlying store, and perform synchronous state updates without manually managing subscriptions.

## Create the state context

```js
import { createStateContext } from "@vundeka/frontend";

export const State = createStateContext();
```

Wrap the relevant component subtree with the provider:

```js
import { h } from "@vundeka/frontend";
import { State } from "./state-context.js";

const tree = h(State.Provider, { value: appState },
  h(Dashboard, {})
);
```

## Component hooks

- `State.useStateScope()` returns the nearest provided Vundeka state scope.
- `State.useStore(name)` returns the named store for imperative integrations.
- `State.useSelector(name, selector, options?)` subscribes to a derived value and rerenders the component only when that selected value changes.
- `State.useUpdate(name)` returns a stable callback that applies a synchronous updater through the scope.

`useSelector` subscribes in a committed effect and requests an immediate current-value delivery. This closes the gap between the initial render snapshot and subscription establishment. The subscription is removed automatically when the component unmounts or the provider/scope changes. Equality defaults to `Object.is`; pass `{ equals }` to customize it.

## Complete example

```js
import { createDOMRenderer, createStateScope, h } from "@vundeka/frontend";
import { createStateContext } from "@vundeka/frontend";

const State = createStateContext();
const scope = createStateScope();
scope.register("counter", counterStore);

function Counter() {
  const count = State.useSelector("counter", state => state.count);
  const update = State.useUpdate("counter");
  return h("button", {
    onClick: () => update(state => ({ ...state, count: state.count + 1 }))
  }, "Count: " + count);
}

const view = createDOMRenderer().mount({
  root: document.querySelector("#app"),
  component: () => h(State.Provider, { value: scope }, h(Counter, {}))
});

// view.dispose() releases component subscriptions; scope.dispose() releases
// application-owned subscriptions and resources.
```

## Lifecycle and error behavior

- A missing provider throws a descriptive error during component render.
- Unknown store names are rejected by the state scope.
- Selector errors follow the scope's existing selector error contract.
- Component subscriptions are effect-owned and automatically cleaned up on unmount.
- State writes remain synchronous; asynchronous work belongs in an async operation, followed by a state update when it completes.

## Scope

This increment adds component hooks on top of the existing state-scope and hook runtimes. It does not add global singleton state, implicit store discovery, cross-component mutation permissions, persistence defaults, or async writes.
