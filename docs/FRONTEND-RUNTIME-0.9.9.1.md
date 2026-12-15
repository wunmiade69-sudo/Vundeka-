# Vundeka Frontend Runtime 0.9.9.1 — DOM Transaction Safety

## Goal

A failed DOM reconciliation must not leave the previously committed application tree partially changed. The renderer treats each DOM commit as a transaction and retains the previous tree until DOM reconciliation succeeds.

## Commit behavior

Before applying a rendered candidate, the renderer records:
- The identity and order of existing child nodes.
- Existing element attributes and synchronized form-control properties.
- Text and comment node values.
- Vundeka-managed event bindings.
- Existing VNode identity keys.
- The active element and text selection.

If a mutation throws during commit, the renderer restores the original child-node relationships and order, restores attributes and properties, reattaches the original managed event handlers, restores VNode keys and focus/selection, then rethrows the original failure. When rollback itself encounters an error, an AggregateError reports both the commit failure and the rollback failure.

## Raw DOM nodes

A raw DOM node passed as a VNode child is represented by an inert placeholder while the detached candidate tree is built. The original caller-owned node is moved into the candidate only during commit. This prevents a render that fails before commit from pulling a live node out of the previously mounted view.

The transaction snapshot also includes the original parent of each raw DOM node so a failed commit can restore its previous location.

## Listener lifecycle

Managed event listeners are snapshotted and restored during rollback. When a successful commit removes or replaces a subtree, its Vundeka-managed listeners are removed after the DOM update succeeds. Disposing a view releases managed listeners from the renderer-owned root subtree.

Listeners added directly by application code with native addEventListener are not owned or removed by Vundeka.

## Failure semantics

- A synchronous render error occurs before the DOM transaction begins and leaves the previously committed tree mounted.
- A DOM mutation failure triggers rollback and leaves the existing view handle pointing at the previous root.
- State/effect lifecycle commits are invoked only after the DOM reconciliation phase completes.
- If the host DOM implementation prevents rollback operations from completing, the renderer surfaces an AggregateError rather than claiming the old tree was fully restored.

## Verification

The unit suite injects failures during attribute synchronization and child insertion after event synchronization. It verifies restoration of attributes, text, node identity and managed listeners, then confirms a later update can succeed. The existing real-browser integration suite remains required.

## Scope

This milestone does not yet provide a general scheduler transaction for component state updates, offscreen/concurrent rendering, SSR or hydration. Lifecycle disposal and pending-state isolation are addressed separately in 0.9.9.2.
