import test from "node:test";
import assert from "node:assert/strict";
import { createFrontendApp } from "../src/app.js";
import { createRouter } from "../src/router.js";
import { createBrowserHarness } from "./helpers.js";

const routes = [
  { path: "/", name: "home", component: "HomeView" },
  { path: "/settings", name: "settings", component: "SettingsView" }
];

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
