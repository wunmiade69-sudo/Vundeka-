# Vundeka Frontend Runtime — 0.9.0-alpha.1

This directory is the source-first frontend runtime track. It is intentionally separate from the registry infrastructure package and from the historical compressed source-release chain.

## First milestone: application runtime and routing

The package provides browser History API routing with deployment base paths; static, nested, dynamic, optional and catch-all route matching; named route resolution; route parameters; repeated query values; hash fragments; parent-to-child route metadata inheritance; route redirects; asynchronous navigation guards; after-navigation hooks; cancellation of superseded navigations; route subscriptions; and popstate support.

The application adapter connects route components to the application's renderer and disposes the previous view on navigation. The renderer remains an explicit adapter: applications pass their existing Vundeka UI renderer through the render callback instead of this package silently choosing a rendering engine.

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
        // Pass the resolved component to the application's official renderer.
        renderWithVundekaUI(component, root, { route });
      }
    });

    await app.mount();

The render callback is an adapter boundary. The component factory and renderer invocation must match the application's actual component definitions and the official renderer contract in its restored Vundeka source tree.

## Current scope and limits

This is the first runtime milestone, not a claim that the complete frontend framework is finished. The router does not own authentication or authorization: guards improve navigation behavior, while protected data and actions must still be enforced by the backend. The application adapter does not implement server-side rendering, hydration or code splitting. Those capabilities require separate milestones and dedicated tests.
