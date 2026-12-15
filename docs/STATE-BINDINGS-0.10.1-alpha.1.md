# Vundeka Typed Component-to-State Bindings — 0.10.1-alpha.1

## Goal

This increment adds runtime-enforced typed props backed by named application stores. Components receive validated values from state and, when a binding is writable, a generated callback to request a validated state update. It preserves the existing renderer adapter and does not introduce a new renderer.

## API

The createTypedBinding(options) helper requires:

- store: registered state-store name.
- select(state): selector for the component prop.
- type: string, number, integer, boolean, object or array.

Optional fields are:

- nullable: accept null in addition to the declared type.
- parse(rawValue, context): convert component input before type checking.
- validate(value, context): return true or undefined to accept, false to reject, or a message string to reject with a useful error.
- equals(previous, next): custom change detection.
- update(currentStoreState, value, context): return the next complete store state, enabling a two-way binding.
- changeProp: override the generated change callback prop. It requires update.

Use mountReactiveComponent({ bindings }) to connect binding descriptors to a component. For a binding named displayName, the component receives displayName and, when writable, onDisplayNameChange.

## State mutation contract

createStateScope().update(name, updater) resolves the store, reads its current state, calls the synchronous updater and writes the resulting state through store.setState(nextState). Stores without setState are read-only through this API. An updater returning a Promise is rejected: asynchronous work must complete before an explicit synchronous state commit.

## Validation semantics

- Initial selected values are checked before the component renderer mounts. A type mismatch rejects the mount and releases established subscriptions.
- External store changes are validated before they are exposed as component props. An invalid update is reported through the reactive adapter's onError callback with phase binding-value; the last valid component prop remains in place.
- Component change callbacks accept direct values or native input events. Number and integer bindings convert input strings; boolean bindings read checked.
- Invalid component input is reported with phase binding-write, thrown back to the caller and never written to the store.
- Disposing the reactive component removes selectors and disconnects the generated change callbacks from further writes.

## Working example

Run the frontend test dependencies and open frontend/examples/typed-state-binding/index.html through a local static server. The page mounts a real Vundeka DOM component through the reactive adapter. Editing the name or age writes to the store, and the summary is updated from the selected state. Decimal or out-of-range age values are rejected without changing the committed store value.

## Explicit limits

This is the first runtime binding increment. It does not yet add static inference from Vundeka source declarations, compiler syntax for binding annotations, async state transactions, automatic schema generation or a global type checker. Async operations, error propagation and compiler diagnostics are tracked as separate 0.10.1 increments.
