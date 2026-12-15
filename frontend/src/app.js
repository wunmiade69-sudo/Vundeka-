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
  let renderTask = Promise.resolve();
  const installedPlugins = new Set();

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
  }

  async function renderRoute(route) {
    const renderId = ++generation;
    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;

    await clearView();
    if (!mounted || controller.signal.aborted || renderId !== generation) return;

    try {
      const result = await render({
        root,
        route,
        component: route.component,
        view: route.view,
        layouts: route.layouts,
        matched: route.matched,
        signal: controller.signal
      });

      const cleanup = typeof result === "function"
        ? result
        : result && typeof result.dispose === "function"
          ? () => result.dispose()
          : null;

      if (!mounted || controller.signal.aborted || renderId !== generation) {
        if (cleanup) {
          try { await cleanup(); }
          catch (error) { reportError(error, { phase: "stale-render-dispose" }); }
        }
        return;
      }

      disposeView = cleanup;
    } catch (error) {
      if (!controller.signal.aborted && renderId === generation) {
        reportError(error, { phase: "render", route });
      }
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  const app = {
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
      } catch (error) {
        mounted = false;
        generation += 1;
        if (activeController) activeController.abort();
        activeController = null;
        if (unsubscribe) unsubscribe();
        unsubscribe = null;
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
      if (stopRouterOnUnmount) router.stop();
    },

    whenIdle() { return renderTask; },
    get isMounted() { return mounted; },
    get router() { return router; },
    get root() { return root; }
  };

  return Object.freeze(app);
}
