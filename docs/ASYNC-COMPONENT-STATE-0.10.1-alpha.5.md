# Vundeka Async Component State — 0.10.1-alpha.5

## Purpose

Alpha.2 introduced the standalone asynchronous operation controller. Alpha.4 added component state subscriptions. This milestone joins those capabilities with a hook that exposes operation lifecycle changes as component state and owns the controller's lifetime.

## API

Import the hook directly or access it from a state context:

    import { createStateContext, h } from "@vundeka/frontend";

    const State = createStateContext();

    function SearchButton() {
      const search = State.useAsyncOperation(
        async (query, { signal }) => {
          const response = await fetch(
            "/api/search?q=" + encodeURIComponent(query),
            { signal }
          );
          if (!response.ok) throw new Error("Search failed: " + response.status);
          return response.json();
        },
        { timeoutMs: 15000 }
      );

      return h("section", {},
        h("button", {
          type: "button",
          disabled: search.status === "pending",
          onClick: () => search.run("compiler")
        }, "Search"),
        h("p", { role: "status" }, "Status: " + search.status),
        search.error ? h("p", { role: "alert" }, search.error.message) : null,
        search.data ? h("pre", {}, JSON.stringify(search.data, null, 2)) : null
      );
    }

The hook returns the current immutable operation snapshot fields (status, data, error, attempt, startedAt, and finishedAt) together with stable run(input), cancel(reason), and reset() methods. The statuses are idle, pending, success, error, cancelled, and disposed. A mounted component is automatically unsubscribed and its owned controller disposed before it unmounts, so active work receives an abort signal.

## Lifecycle and concurrency rules

- The controller is created once per mounted component instance. It is not a global singleton and is not shared between component instances.
- A later executor function supplied on a rerender is used by subsequent runs without replacing the controller.
- Controller options such as timeoutMs, initialData, and onError are captured on the first render. Remount the component to change those options.
- Starting a run publishes pending; success publishes success; failures publish error and remain rejected to the caller.
- cancel() publishes cancelled and rejects the active run with AbortError. Starting a replacement run aborts the prior run, and the async-operation controller prevents stale results from replacing the newer snapshot.
- reset() aborts active work and returns the snapshot to idle, preserving the controller's attempt counter.
- On unmount, the hook first removes its subscription and then disposes the controller. The controller aborts active work. The caller's run promise still settles with its cancellation error and should be handled when launched outside a managed event handler.

## State-store integration

Use State.useUpdate(storeName) when an operation's successful result should update application data:

    function ProfileLoader() {
      const updateProfile = State.useUpdate("profile");
      const loadProfile = State.useAsyncOperation(
        async (userId, { signal }) => {
          const response = await fetch("/api/users/" + userId, { signal });
          if (!response.ok) throw new Error("Profile request failed");
          return response.json();
        }
      );

      async function load(userId) {
        const profile = await loadProfile.run(userId);
        updateProfile(() => profile);
      }

      return h("button", {
        onClick: () => { void load("42").catch(console.error); }
      }, "Load profile");
    }

The hook does not silently write results into a store. Applications choose the target store and update policy explicitly. This keeps network data ownership, authorization checks, validation, and conflict resolution in application code.

## Verification

- Unit tests cover pending/success rendering, error rendering and promise rejection, cancellation, unmount abort, latest-executor behavior, and option validation.
- Existing operation-controller tests continue to cover stale response suppression, cancellation settlement, timeouts, reset, disposal, and subscriber isolation.
- Runnable example: frontend/examples/async-component-state/index.html.
- Run npm run check, npm test, and npm run test:browser from frontend/.

## Scope boundary

This hook does not add compiler-level async syntax, server-side rendering, automatic retries, implicit global state, or automatic writes to application stores. Network requests remain application-defined and should use AbortSignal, validate responses, and keep credentials out of persisted state.
