# Vundeka Frontend Runtime 0.9.9.2 — Lifecycle and Memory Safety

## Goal

A component update must remain staged until the DOM commit succeeds. Unmounting a component must release its effects, pending state work, dispatch references and renderer-managed DOM listeners.

## Transactional state updates

Calling a `useState` setter queues a value for the next render rather than changing the committed hook slot immediately.

- Multiple updates to the same state slot are evaluated in call order against the latest queued value.
- The next render applies queued values to draft hook slots.
- A successful DOM commit consumes the updates and publishes the new hook state.
- A render or DOM commit failure leaves the previously committed hook state unchanged and retains queued updates for a later successful render.
- If a component is removed before its pending updates can commit, its queue is discarded.

Functional state updater callbacks are evaluated once when the setter is called. They should remain pure and return the next state value.

## Unmount and disposal

When a component is removed or replaced:
- Effect cleanups run in reverse hook order.
- A cleanup failure is reported through the renderer's `onError` callback and does not prevent the remaining cleanups from running.
- Retained state setters are disconnected from the runtime. Calling a setter after unmount is a no-op.
- Pending state updates and hook slots are cleared so memoized values, refs and callback closures are not retained by the renderer.
- Renderer-managed DOM event listeners are removed from successfully detached subtrees. View disposal removes them from the renderer-owned root subtree.

Vundeka only owns event listeners registered through its DOM event bridge. Native listeners added directly by application code remain the application's responsibility.

## Failure and retry

A failed render or DOM commit does not consume the queued state updates. After the cause of the failure is corrected, the next successful render applies the retained updates. Updates targeting a component that has already unmounted are discarded.

## Verification

The tests cover:
- Multiple queued functional updates.
- Failed render followed by a successful retry.
- Pending updates discarded when the component unmounts before the scheduled render.
- Stale setters called after unmount.
- Effect cleanup ordering and isolation when a cleanup throws.
- Managed event listener release after subtree removal and view disposal.
- Existing DOM rollback, raw DOM node staging and browser integration coverage from 0.9.9.1.

## Scope

This milestone improves the synchronous client renderer's state and disposal lifecycle. It does not add concurrent rendering, SSR, hydration, background scheduling, heap snapshots or a cross-application global resource manager.
