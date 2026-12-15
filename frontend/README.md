# Vundeka Frontend Runtime — 0.9.3-alpha.1

This directory is the source-first frontend runtime track. It remains separate from the historical compressed compiler source chain and the registry infrastructure package.

## Runtime and routing

The package provides browser History API routing, deployment base paths, nested/dynamic/optional/catch-all route matching, named routes, query and hash handling, redirects, asynchronous guards, cancellation of superseded navigation, route subscriptions and nested route layout descriptors.

## Install and test

Requires Node.js 20 or newer.

    cd frontend
    npm install
    npm run check
    npm test
    npx playwright install chromium
    npm run test:browser

The default unit suite has no browser requirement. The browser suite uses Playwright and a real Chromium instance.

## Reactive component adapter

Vundeka does not force one component renderer on every application. The reactive bridge defines an explicit adapter contract. The adapter mounts a component once and returns an update/dispose handle; Vundeka connects selected state values to that handle.

    import { mountReactiveComponent } from "@vundeka/frontend";

    const view = await mountReactiveComponent({
      renderer: {
        mount({ component, root, props }) {
          const instance = mountWithYourRenderer(component, root, props);
          return {
            update(nextProps) {
              instance.update(nextProps);
            },
            dispose() {
              instance.dispose();
            }
          };
        }
      },
      component: Counter,
      root: document.querySelector("#counter"),
      state: routeState,
      props: { label: "Items" },
      bindings: {
        count: {
          store: "cart",
          select: state => state.items.length
        }
      }
    });

    // The adapter receives new props when the selected state changes.
    await view.setProps({ label: "Basket items" });
    await view.dispose();

A compatible renderer adapter must provide `mount({ component, root, props, state })` and return `{ update(nextProps), dispose() }`. Updates may be asynchronous; Vundeka serializes overlapping updates and applies the latest queued props. `setProps()` merges ordinary props, while state-bound props remain authoritative. Selector subscriptions are installed before asynchronous mounting and are released on disposal or mount failure.

This is an integration boundary, not a built-in virtual DOM or a claim that the historical `packages/ui` renderer has gained a diffing engine. Existing UI renderers opt into incremental updates through this adapter.

## Route-aware links

`createRouterLink()` creates a native accessible `<a>` element and connects it to the router.

    import { createRouterLink } from "@vundeka/frontend";

    const link = createRouterLink({
      router,
      to: { name: "profile", params: { userId: "42" } },
      document,
      children: "Profile",
      className: "navigation-link",
      activeClass: "is-active"
    });

    document.querySelector("nav").append(link.element);

    // Dispose the link when its containing view is removed.
    link.dispose();

Links use the router's resolved URL, intercept ordinary same-tab clicks, preserve modified clicks and non-`_self` targets, and track active/ARIA-current state across navigation and browser history. Text children are inserted as text, not HTML. The returned controller owns the route subscription and event listener and must be disposed with the containing view.

## Application state integration

Vundeka 0.9.2 introduced application and route-view state scopes, dependency providers, store subscriptions, derived selectors and explicit versioned persistence. The reactive adapter accepts a route-view state scope so its subscriptions are automatically released when the application disposes that view.

Persistence remains opt-in and requires an injected storage adapter plus a field-selection function. Do not persist access tokens, private keys, wallet secrets or other credentials.

## Browser verification

The Playwright Chromium suite runs a real browser against the frontend source. It exercises a real click on a router link, history back navigation, active link and `aria-current` updates, state-driven DOM updates through an adapter, and subscription cleanup after app unmount.

## Current scope and limits

The renderer adapter provides lifecycle-safe prop updates, but it does not implement virtual DOM diffing, automatic component dependency tracking or a new built-in DOM renderer. Adapter authors remain responsible for efficient component updates. The native router link helper is a DOM primitive; it is not a visual design-system component. Server rendering, hydration, code splitting, hot-module replacement, visual regression and cross-browser coverage remain separate milestones.
