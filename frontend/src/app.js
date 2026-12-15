import { createStateScope } from "./state.js";

export function createFrontendApp(options = {}) {
  const { router, root, render, onError = () => {}, stopRouterOnUnmount = true } = options;

  if (!router || typeof router.subscribe !== "function" || typeof router.start !== "function") {
    throw new TypeError("A Vundeka router is required");
  }
  if (!root || typeof root !== "object") throw new TypeError("A mount root is required");
  if (typeof render !== "function") throw new TypeError("A render adapter is required");
  if (typeof onError !== "function") throw new TypeError("onError must be a function");

  let mounted = false;
  let generation = 0;
  let unsubscribe = null;
  let activeController = null;
  let disposeView = null;
  let activeViewState = null;
  let renderTask = Promise.resolve();
  const installedPlugins = new Set();
  const mountHooks = new Set();
  const activeMountCleanups = [];
  const state = options.state ?? createStateScope({
    onError(error, context) { reportError(error, { ...context, phase: "state-" + context.phase }); }
  });

  if (!state || typeof state.fork !== "function" ||
      typeof state.provide !== "function" || typeof state.inject !== "function" ||
      typeof state.dispose !== "function") {
    throw new TypeError("state must be a Vundeka state scope");
  }

  function reportError(error, context) {
    try { onError(error, context); } catch {}
  }

  async function clearView() {
    const dispose = disposeView;
    disposeView = null;
    if (dispose) {
      try { await dispose(); }
      catch (error) { reportError(error, { phase: "dispose" }); }
    }
    if (activeViewState) {
      activeViewState.dispose();
      activeViewState = null;
    }
  }

  async function renderRoute(route) {
    const renderId = ++generation;
    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;

    await clearView();
    if (!mounted || controller.signal.aborted || renderId !== generation) return;

    const viewState = state.fork();
    let released = false;

    async function releaseView(cleanup) {
      if (released) return;
      released = true;
      try {
        if (cleanup) await cleanup();
      } finally {
        viewState.dispose();
        if (activeViewState === viewState) activeViewState = null;
      }
    }

    try {
      const result = await render({
        root,
        route,
        component: route.component,
        view: route.view,
        layouts: route.layouts,
        matched: route.matched,
        state: viewState,
        provide: (key, value) => viewState.provide(key, value),
        inject: (key, fallback) => viewState.inject(key, fallback),
        store: name => viewState.get(name),
        subscribe: (name, listener) => viewState.subscribe(name, listener),
        select: (name, selector, listener, selectionOptions) =>
          viewState.select(name, selector, listener, selectionOptions),
        persist: (name, persistenceOptions) => viewState.persist(name, persistenceOptions),
        signal: controller.signal
      });

      const rendererCleanup = typeof result === "function"
        ? result
        : result && typeof result.dispose === "function"
          ? () => result.dispose()
          : null;
      const cleanup = () => releaseView(rendererCleanup);

      if (!mounted || controller.signal.aborted || renderId !== generation) {
        await cleanup();
        return;
      }

      activeViewState = viewState;
      disposeView = cleanup;
    } catch (error) {
      await releaseView(null);
      if (!controller.signal.aborted && renderId === generation) {
        reportError(error, { phase: "render", route });
      }
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  async function cleanupMountHooks() {
    for (const cleanup of activeMountCleanups.splice(0).reverse()) {
      try { await cleanup(); }
      catch (error) { reportError(error, { phase: "mount-cleanup" }); }
    }
  }

  const app = {
    onMount(callback) {
      if (mounted) throw new Error("Mount hooks must be registered before mounting");
      if (typeof callback !== "function") throw new TypeError("onMount requires a function");
      mountHooks.add(callback);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        mountHooks.delete(callback);
      };
    },

    use(plugin) {
      if (mounted) throw new Error("Plugins must be installed before mounting");
      if (!plugin || (typeof plugin !== "function" && typeof plugin.install !== "function")) {
        throw new TypeError("A plugin must be a function or expose install(app)");
      }
      if (installedPlugins.has(plugin)) return app;
      installedPlugins.add(plugin);
      if (typeof plugin === "function") plugin(app);
      else plugin.install(app);
      return app;
    },

    provide(key, value) {
      state.provide(key, value);
      return app;
    },

    inject(key, fallback) {
      return state.inject(key, fallback);
    },

    registerStore(name, store) {
      return state.register(name, store);
    },

    store(name) {
      return state.get(name);
    },

    subscribe(name, listener) {
      return state.subscribe(name, listener);
    },

    select(name, selector, listener, selectionOptions) {
      return state.select(name, selector, listener, selectionOptions);
    },

    persist(name, persistenceOptions) {
      return state.persist(name, persistenceOptions);
    },

    async mount() {
      if (mounted) return app;
      mounted = true;
      unsubscribe = router.subscribe(route => {
        renderTask = renderRoute(route);
      });

      try {
        await router.start();
        if (router.currentRoute && generation === 0) {
          renderTask = renderRoute(router.currentRoute);
        }
        await renderTask;
        for (const hook of mountHooks) {
          const cleanup = await hook(app);
          if (typeof cleanup === "function") activeMountCleanups.push(cleanup);
        }
      } catch (error) {
        mounted = false;
        generation += 1;
        if (activeController) activeController.abort();
        activeController = null;
        if (unsubscribe) unsubscribe();
        unsubscribe = null;
        await clearView();
        await cleanupMountHooks();
        state.dispose();
        reportError(error, { phase: "mount" });
        throw error;
      }
      return app;
    },

    async unmount() {
      if (!mounted) return;
      mounted = false;
      generation += 1;
      if (activeController) activeController.abort();
      activeController = null;
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      await clearView();
      await cleanupMountHooks();
      state.dispose();
      if (stopRouterOnUnmount) router.stop();
    },

    whenIdle() { return renderTask; },
    get isMounted() { return mounted; },
    get router() { return router; },
    get root() { return root; },
    get state() { return state; }
  };

  return Object.freeze(app);
}
