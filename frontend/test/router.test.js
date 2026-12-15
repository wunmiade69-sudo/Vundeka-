import test from "node:test";
import assert from "node:assert/strict";
import { createRouter } from "../src/router.js";
import { createBrowserHarness } from "./helpers.js";

const routes = [
  { path: "/", name: "home", component: "Home" },
  {
    path: "/account",
    component: "AccountLayout",
    meta: { requiresAuth: true },
    children: [
      { path: "profile/:userId", name: "profile", component: "Profile" },
      { path: "settings/:section?", name: "settings", component: "Settings" }
    ]
  },
  { path: "/docs/*", name: "docs", component: "Docs" }
];

test("resolves static, nested, dynamic, optional and wildcard routes", () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });

  const profile = router.resolve({ name: "profile", params: { userId: "ada lovelace" } });
  assert.equal(profile.path, "/account/profile/ada%20lovelace");
  assert.equal(profile.name, "profile");
  assert.equal(profile.params.userId, "ada lovelace");
  assert.equal(profile.meta.requiresAuth, true);
  assert.deepEqual(profile.matched.map(route => route.path), ["/account", "profile/:userId"]);

  const settings = router.resolve({ name: "settings" });
  assert.equal(settings.path, "/account/settings");

  const docs = router.resolve("/docs/guides/getting-started?lang=en&tag=a&tag=b#install");
  assert.equal(docs.name, "docs");
  assert.equal(docs.params.pathMatch, "guides/getting-started");
  assert.deepEqual(docs.query, { lang: "en", tag: ["a", "b"] });
  assert.equal(docs.hash, "#install");
});

test("supports named target query and hash serialization", () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const route = router.resolve({
    name: "profile",
    params: { userId: "42" },
    query: { q: "hello world", tags: ["a", "b"], ignored: null },
    hash: "activity"
  });

  assert.equal(route.fullPath, "/account/profile/42?q=hello+world&tags=a&tags=b#activity");
  assert.equal(route.href, route.fullPath);
});

test("navigation commits history and emits subscriptions", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  const seen = [];
  router.subscribe((to, from) => seen.push([to.name, from?.name || null]));

  await router.start();
  assert.equal(router.currentRoute.name, "home");
  await router.navigate("/account/profile/7");
  assert.equal(browser.location.pathname, "/account/profile/7");
  assert.deepEqual(seen, [["home", null], ["profile", "home"]]);
  assert.equal(browser.historyLength, 2);

  await router.navigate("/account/settings", { replace: true });
  assert.equal(browser.historyLength, 2);
  assert.equal(router.currentRoute.name, "settings");
});

test("guards can block or redirect navigation", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  await router.start();

  const removeGuard = router.beforeEach(to => {
    if (to.meta.requiresAuth) return { name: "home" };
  });
  const redirected = await router.navigate("/account/profile/9");
  assert.equal(redirected.status, "duplicated");
  assert.equal(router.currentRoute.name, "home");

  removeGuard();
  const removeBlocker = router.beforeEach(to => to.name === "docs" ? false : undefined);
  const result = await router.navigate("/docs/intro");
  assert.equal(result.status, "blocked");
  assert.equal(router.currentRoute.name, "home");
  removeBlocker();
});

test("route-level redirects and redirect loops are handled", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({
    window: browser,
    routes: [
      { path: "/", name: "home", component: "Home" },
      { path: "/old", redirect: "/new" },
      { path: "/new", name: "new", component: "New" }
    ]
  });
  await router.start();
  const result = await router.navigate("/old");
  assert.equal(result.status, "success");
  assert.equal(router.currentRoute.name, "new");

  const loop = createRouter({
    window: createBrowserHarness(),
    routes: [
      { path: "/", component: "Home" },
      { path: "/a", redirect: "/b" },
      { path: "/b", redirect: "/a" }
    ]
  });
  await loop.start();
  await assert.rejects(() => loop.navigate("/a"), /Too many route redirects/);
});

test("a newer navigation cancels a pending asynchronous guard", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  await router.start();

  let release;
  router.beforeEach(to => {
    if (to.name === "profile") return new Promise(resolve => { release = resolve; });
  });

  const pending = router.navigate("/account/profile/3");
  await Promise.resolve();
  const next = await router.navigate("/");
  release(true);
  const old = await pending;

  assert.equal(next.status, "duplicated");
  assert.equal(old.status, "cancelled");
  assert.equal(router.currentRoute.name, "home");
});

test("popstate navigation updates route and stop removes the listener", async () => {
  const browser = createBrowserHarness();
  const router = createRouter({ routes, window: browser });
  await router.start();
  await router.navigate("/account/profile/11");
  await router.navigate("/account/settings");
  assert.equal(router.currentRoute.name, "settings");

  router.back();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(router.currentRoute.name, "profile");
  router.stop();
  router.back();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(router.currentRoute.name, "profile");
});

test("applies a deployment base path and rejects external or out-of-base URLs", () => {
  const browser = createBrowserHarness("http://vundeka.test/app/");
  const router = createRouter({ routes, window: browser, base: "/app/" });
  assert.equal(router.resolve("/account/profile/2").href, "/app/account/profile/2");
  assert.throws(() => router.resolve("https://outside.example/"), /External URLs/);
  assert.throws(() => router.resolve("http://vundeka.test/other"), /outside the router base/);
});

test("validates ambiguous route definitions", () => {
  const browser = createBrowserHarness();
  assert.throws(() => createRouter({
    window: browser,
    routes: [{ path: "/:id/:id", component: "Bad" }]
  }), /Duplicate route parameter/);
  assert.throws(() => createRouter({
    window: browser,
    routes: [{ path: "/a", name: "same" }, { path: "/b", name: "same" }]
  }), /Duplicate route name/);
});


test("builds an immutable nested layout view tree from matched routes", () => {
  const browser = createBrowserHarness();
  const RootLayout = { name: "RootLayout" };
  const AccountLayout = { name: "AccountLayout" };
  const ProfilePage = { name: "ProfilePage" };
  const router = createRouter({
    routes: [
      {
        path: "/",
        component: RootLayout,
        children: [
          {
            path: "account",
            component: AccountLayout,
            children: [
              { path: "profile/:id", name: "profile", component: ProfilePage }
            ]
          }
        ]
      }
    ],
    window: browser
  });

  const route = router.resolve("/account/profile/12");
  assert.deepEqual(route.layouts, [RootLayout, AccountLayout]);
  assert.equal(route.view.type, "layout");
  assert.equal(route.view.component, RootLayout);
  assert.equal(route.view.child.type, "layout");
  assert.equal(route.view.child.component, AccountLayout);
  assert.equal(route.view.child.child.type, "page");
  assert.equal(route.view.child.child.component, ProfilePage);
  assert.equal(route.view.child.child.route.path, "profile/:id");
  assert.equal(Object.isFrozen(route.view), true);
  assert.equal(Object.isFrozen(route.layouts), true);
});

test("supports an explicit layout on a leaf route and not-found views", () => {
  const browser = createBrowserHarness();
  const Shell = { name: "Shell" };
  const Page = { name: "Page" };
  const Missing = { name: "Missing" };
  const router = createRouter({
    routes: [{ path: "/", component: Page }, { path: "/reports", layout: Shell, component: Page }],
    window: browser,
    notFound: Missing
  });

  const reports = router.resolve("/reports");
  assert.deepEqual(reports.layouts, [Shell]);
  assert.equal(reports.view.type, "layout");
  assert.equal(reports.view.child.component, Page);

  const missing = router.resolve("/unknown");
  assert.equal(missing.notFound, true);
  assert.equal(missing.view.type, "not-found");
  assert.equal(missing.view.component, Missing);
});
