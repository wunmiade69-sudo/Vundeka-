import test from "node:test";
import assert from "node:assert/strict";
import { createFrontendApp } from "../src/app.js";
import { createRouter } from "../src/router.js";
import { createBrowserHarness } from "./helpers.js";

const routes = [
  { path: "/", name: "home", component: "HomeView" },
  { path: "/settings", name: "settings", component: "SettingsView" }
];

function createStore(initialState) {
  let state = initialState;
  const listeners = new Set();
  return {
    getState() { return state; },
    setState(next) {
      state = next;
      for (const listener of [...listeners]) listener(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() { return listeners.size; }
  };
}

test("mount renders current route and navigation disposes the previous view", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const calls = [];
  const app = createFrontendApp({
    router,
    root: {},
    render({ route, component }) {
      calls.push(["render", route.name, component]);
      return () => calls.push(["dispose", route.name]);
    }
  });

  await app.mount();
  await router.navigate("/settings");
  await app.whenIdle();
  assert.deepEqual(calls, [
    ["render", "home", "HomeView"],
    ["dispose", "home"],
    ["render", "settings", "SettingsView"]
  ]);

  await app.unmount();
  assert.deepEqual(calls.at(-1), ["dispose", "settings"]);
  assert.equal(app.isMounted, false);
});

test("plugins install once and cannot be added after mount", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const app = createFrontendApp({ router, root: {}, render() {} });
  let installs = 0;
  const plugin = { install() { installs += 1; } };

  app.use(plugin).use(plugin);
  assert.equal(installs, 1);
  await app.mount();
  assert.throws(() => app.use(() => {}), /before mounting/);
  await app.unmount();
});

test("invalid application adapters fail early", () => {
  assert.throws(() => createFrontendApp({}), /router is required/);
  const router = createRouter({ routes, window: createBrowserHarness() });
  assert.throws(() => createFrontendApp({ router, root: {} }), /render adapter/);
});

test("render errors are reported without breaking subsequent navigation", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const failures = [];
  const app = createFrontendApp({
    router,
    root: {},
    render({ route }) {
      if (route.name === "home") throw new Error("initial render failed");
    },
    onError(error, context) { failures.push([error.message, context.phase]); }
  });

  await app.mount();
  await router.navigate("/settings");
  assert.deepEqual(failures, [["initial render failed", "render"]]);
  await app.unmount();
});

test("passes the composed route view tree to the rendering adapter", async () => {
  const browser = createBrowserHarness("http://vundeka.test/reports");
  const RootLayout = { name: "RootLayout" };
  const Page = { name: "ReportsPage" };
  const router = createRouter({
    routes: [{
      path: "/",
      component: RootLayout,
      children: [{ path: "reports", name: "reports", component: Page }]
    }],
    window: browser
  });
  let rendered;
  const app = createFrontendApp({
    router,
    root: {},
    render(context) { rendered = context; }
  });

  await app.mount();
  assert.equal(rendered.component, Page);
  assert.deepEqual(rendered.layouts, [RootLayout]);
  assert.equal(rendered.view.type, "layout");
  assert.equal(rendered.view.component, RootLayout);
  assert.equal(rendered.view.child.component, Page);
  assert.equal(rendered.matched.length, 2);
  await app.unmount();
});

test("shares application state with the renderer and cleans view subscriptions on navigation", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const store = createStore({ count: 0 });
  const seen = [];
  let app;
  app = createFrontendApp({
    router,
    root: {},
    render({ route, select }) {
      select("counter", state => state.count, value => seen.push([route.name, value]), { immediate: true });
    }
  });
  app.registerStore("counter", store);

  await app.mount();
  assert.equal(store.listenerCount, 1);
  store.setState({ count: 1 });
  assert.deepEqual(seen, [["home", 0], ["home", 1]]);

  await router.navigate("/settings");
  await app.whenIdle();
  assert.equal(store.listenerCount, 1);
  store.setState({ count: 2 });
  assert.deepEqual(seen, [["home", 0], ["home", 1], ["settings", 1], ["settings", 2]]);

  await app.unmount();
  assert.equal(store.listenerCount, 0);
  store.setState({ count: 3 });
  assert.deepEqual(seen, [["home", 0], ["home", 1], ["settings", 1], ["settings", 2]]);
});

test("application providers are inherited by each route view", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const token = Symbol("api");
  const service = { ready: true };
  let injected;
  const app = createFrontendApp({
    router,
    root: {},
    render({ inject }) { injected = inject(token); }
  });
  app.provide(token, service);
  await app.mount();
  assert.equal(injected, service);
  await app.unmount();
});


test("application mount hooks run after the first view and clean up in reverse order", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const events = [];
  const app = createFrontendApp({
    router,
    root: {},
    render({ route }) { events.push("render:" + route.name); }
  });

  app.use({
    install(application) {
      application.onMount(async () => {
        events.push("plugin:mount");
        return async () => events.push("plugin:dispose");
      });
    }
  });
  app.onMount(() => {
    events.push("app:mount");
    return () => events.push("app:dispose");
  });

  await app.mount();
  assert.deepEqual(events, ["render:home", "plugin:mount", "app:mount"]);
  await app.unmount();
  assert.deepEqual(events, [
    "render:home", "plugin:mount", "app:mount", "app:dispose", "plugin:dispose"
  ]);
});

test("failed application mount hooks clean up earlier hooks", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const events = [];
  const failures = [];
  const app = createFrontendApp({
    router,
    root: {},
    render() {},
    onError(error, context) { failures.push([error.message, context.phase]); }
  });

  app.onMount(() => {
    events.push("first:mount");
    return () => events.push("first:dispose");
  });
  app.onMount(() => {
    events.push("second:mount");
    throw new Error("mount hook failed");
  });

  await assert.rejects(app.mount(), /mount hook failed/);
  assert.deepEqual(events, ["first:mount", "second:mount", "first:dispose"]);
  assert.deepEqual(failures, [["mount hook failed", "mount"]]);
  assert.equal(app.isMounted, false);
});
