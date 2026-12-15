# Vundeka Frontend Runtime — 0.9.2-alpha.1

This directory is the source-first frontend runtime track. It is intentionally separate from the registry infrastructure package and from the historical compressed source-release chain.

## Application runtime and routing

The package provides browser History API routing with deployment base paths; static, nested, dynamic, optional and catch-all route matching; named route resolution; route parameters; repeated query values; hash fragments; parent-to-child route metadata inheritance; redirects; asynchronous navigation guards; after-navigation hooks; cancellation of superseded navigation; route subscriptions; and popstate support.

The application adapter connects route components to the application's renderer, composes nested route layouts and disposes the previous view on navigation. The renderer remains an explicit adapter: applications pass their existing Vundeka UI renderer through the render callback instead of this package silently choosing a rendering engine.

## Install and test

This package has no third-party dependencies and requires Node.js 20 or newer.

    cd frontend
    npm test
    npm run check

## Router usage

    import { createRouter } from "@vundeka/frontend";

    const router = createRouter({
      routes: [
        { path: "/", name: "home", component: HomePage },
        {
          path: "/account",
          component: AccountLayout,
          meta: { requiresAuth: true },
          children: [
            { path: "profile/:userId", name: "profile", component: ProfilePage }
          ]
        }
      ]
    });

    router.beforeEach((to) => {
      if (to.meta.requiresAuth && !isSignedIn()) return { name: "home" };
    });

    await router.start();
    await router.navigate({ name: "profile", params: { userId: "42" } });

## Connect the existing renderer

    import { createFrontendApp, createRouter } from "@vundeka/frontend";

    const router = createRouter({ routes });
    const app = createFrontendApp({
      router,
      root: document.querySelector("#app"),
      render({ root, component, route }) {
        renderWithVundekaUI(component, root, { route });
      }
    });

    await app.mount();

The render callback is an adapter boundary. The component factory and renderer invocation must match the application's actual component definitions and the official renderer contract in its restored Vundeka source tree.

## Nested route layouts

Route records may declare `layout` as a layout component. A route with children may use its `component` as the parent layout. The leaf route's `component` remains the page component. Layouts are composed from outermost to innermost into an immutable, renderer-neutral `route.view` tree, and `route.layouts` exposes the ordered layout list.

## Application state integration

Vundeka 0.9.2 connects existing state stores to the frontend lifecycle. It does not replace the store or dictate how applications mutate it. A compatible store exposes `getState()` and `subscribe(listener)`; the subscription must return an unsubscribe function.

    import { createFrontendApp, createRouter } from "@vundeka/frontend";

    const app = createFrontendApp({
      router: createRouter({ routes }),
      root: document.querySelector("#app"),
      render({ component, root, state, select }) {
        const stop = select("session", value => value.user, user => {
          renderWithVundekaUI(component, root, { user });
        }, { immediate: true });

        renderWithVundekaUI(component, root, {
          user: state.snapshot("session", value => value.user)
        });

        // The returned cleanup is called before the next route view is rendered.
        return stop;
      }
    });

    app.registerStore("session", existingSessionStore);
    app.provide("api", apiClient);
    await app.mount();

The application scope provides `app.provide(key, value)`, `app.inject(key, fallback)`, `app.registerStore(name, store)`, `app.store(name)`, `app.subscribe(name, listener)`, `app.select(name, selector, listener, options)` and `app.persist(name, options)`. The renderer receives a child `state` scope and equivalent `provide`, `inject`, `store`, `subscribe`, `select` and `persist` helpers. Child scopes inherit application providers and stores. View-scope subscriptions are disposed on route changes; application-scope subscriptions are disposed on unmount.

Selectors receive the current store state. Subscribers receive `(nextValue, previousValue)` and are called only when the selected value changes according to the supplied equality function (default: `Object.is`). Set `immediate: true` to receive the current value when subscribing.

### Explicit persistence

Persistence is opt-in and requires an explicitly supplied storage adapter and a restore callback. This avoids silently choosing browser storage or persisting credentials and private state.

    app.persist("preferences", {
      key: "my-app:preferences",
      version: 1,
      storage: window.localStorage,
      select: state => ({ theme: state.theme, compactMode: state.compactMode }),
      restore: saved => preferencesStore.setState(current => ({ ...current, ...saved }))
    });

Only the object returned by `select` is persisted. Use a versioned key, select only non-sensitive fields, and keep access tokens, private keys, wallet secrets and other credentials out of persistence. Storage access and serialization errors are reported through the app's `onError` callback; they do not break store updates. Supply a different adapter for tests, server rendering, or non-browser environments.

## Current scope and limits

The frontend package remains an alpha framework foundation. The router does not own authentication or authorization; protected data and actions must still be enforced by the backend. The UI renderer remains replaceable and is responsible for actual component instantiation and DOM updates. State subscriptions provide a lifecycle-aware update signal, but this package does not claim automatic DOM reconciliation or impose a component re-render strategy. Server rendering, hydration, code splitting, hot-module replacement and real-browser visual regression testing remain separate milestones.
