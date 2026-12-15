function assertStore(store) {
  if (!store || typeof store !== "object" ||
      typeof store.getState !== "function" ||
      typeof store.subscribe !== "function") {
    throw new TypeError("A state store must expose getState() and subscribe(listener)");
  }
}

function assertName(name, label = "Store name") {
  if (typeof name !== "string" || !name.trim()) {
    throw new TypeError(label + " must be a non-empty string");
  }
}

function assertCallback(callback, label) {
  if (typeof callback !== "function") throw new TypeError(label + " must be a function");
}

function identity(value) {
  return value;
}

export function attachStatePersistence(store, options = {}) {
  assertStore(store);
  const {
    key,
    storage,
    restore,
    select = identity,
    version = 1,
    serialize = JSON.stringify,
    deserialize = JSON.parse,
    onError = () => {}
  } = options;

  if (typeof key !== "string" || !key.trim()) throw new TypeError("Persistence key must be a non-empty string");
  if (!storage || typeof storage.getItem !== "function" ||
      typeof storage.setItem !== "function" || typeof storage.removeItem !== "function") {
    throw new TypeError("Persistence requires an explicitly supplied Storage-compatible adapter");
  }
  assertCallback(restore, "restore");
  assertCallback(select, "select");
  assertCallback(serialize, "serialize");
  assertCallback(deserialize, "deserialize");
  assertCallback(onError, "onError");
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new TypeError("Persistence version must be a positive safe integer");
  }

  function report(error, phase) {
    try { onError(error, { phase, key }); } catch {}
  }

  let raw;
  try {
    raw = storage.getItem(key);
    if (raw !== null && raw !== undefined) {
      const envelope = deserialize(raw);
      if (envelope && typeof envelope === "object" &&
          envelope.version === version &&
          Object.prototype.hasOwnProperty.call(envelope, "data")) {
        restore(envelope.data, { version, store });
      }
    }
  } catch (error) {
    report(error, "restore");
  }

  let active = true;

  function write() {
    const data = select(store.getState());
    const encoded = serialize({ version, data });
    if (typeof encoded !== "string") {
      throw new TypeError("Persistence serializer must return a string");
    }
    storage.setItem(key, encoded);
  }

  const unsubscribe = store.subscribe(() => {
    if (!active) return;
    try { write(); }
    catch (error) { report(error, "write"); }
  });

  if (typeof unsubscribe !== "function") {
    throw new TypeError("State store subscribe(listener) must return an unsubscribe function");
  }

  function stop() {
    if (!active) return;
    active = false;
    unsubscribe();
  }

  function clear() {
    storage.removeItem(key);
  }

  return Object.freeze({
    stop,
    clear,
    flush() {
      try { write(); }
      catch (error) { report(error, "write"); }
    },
    get isActive() { return active; }
  });
}

export function createStateScope(options = {}) {
  const parent = options.parent ?? null;
  const onError = options.onError ?? parent?.onError ?? (() => {});
  if (typeof onError !== "function") throw new TypeError("onError must be a function");

  const providers = new Map();
  const stores = new Map();
  const cleanups = new Set();
  const storeCleanups = new Map();
  const children = new Set();

  function report(error, context) {
    try { onError(error, context); } catch {}
  }

  function track(cleanup, storeName = null) {
    let active = true;
    const tracked = () => {
      if (!active) return;
      active = false;
      cleanups.delete(tracked);
      if (storeName !== null) {
        const group = storeCleanups.get(storeName);
        group?.delete(tracked);
        if (group?.size === 0) storeCleanups.delete(storeName);
      }
      try { cleanup(); }
      catch (error) { report(error, { phase: "cleanup", store: storeName }); }
    };
    cleanups.add(tracked);
    if (storeName !== null) {
      if (!storeCleanups.has(storeName)) storeCleanups.set(storeName, new Set());
      storeCleanups.get(storeName).add(tracked);
    }
    return tracked;
  }

  function resolveStore(name) {
    assertName(name);
    if (stores.has(name)) return stores.get(name);
    if (parent) return parent.get(name);
    throw new Error("Unknown Vundeka state store: " + name);
  }

  function provide(key, value) {
    if (key === undefined || key === null) throw new TypeError("A provider key is required");
    providers.set(key, value);
    return scope;
  }

  function inject(key, fallback) {
    if (key === undefined || key === null) throw new TypeError("A provider key is required");
    if (providers.has(key)) return providers.get(key);
    if (parent) return parent.inject(key, fallback);
    return fallback;
  }

  function register(name, store) {
    assertName(name);
    assertStore(store);
    if (stores.has(name)) throw new Error("A state store is already registered as: " + name);
    stores.set(name, store);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      for (const cleanup of [...(storeCleanups.get(name) ?? [])]) cleanup();
      if (stores.get(name) === store) stores.delete(name);
    };
  }

  function subscribe(name, listener) {
    const store = resolveStore(name);
    assertCallback(listener, "State subscriber");
    const unsubscribe = store.subscribe(() => {
      try { listener(store.getState()); }
      catch (error) { report(error, { phase: "subscriber", store: name }); }
    });
    if (typeof unsubscribe !== "function") {
      throw new TypeError("State store subscribe(listener) must return an unsubscribe function");
    }
    let stopSource = unsubscribe;
    return track(() => stopSource(), name);
  }

  function select(name, selector, listener, selectionOptions = {}) {
    assertCallback(selector, "Selector");
    assertCallback(listener, "Selector subscriber");
    const equals = selectionOptions.equals ?? Object.is;
    if (typeof equals !== "function") throw new TypeError("Selector equality check must be a function");
    const store = resolveStore(name);
    let previous;
    try { previous = selector(store.getState()); }
    catch (error) {
      report(error, { phase: "selector-initial", store: name });
      throw error;
    }

    const stop = subscribe(name, state => {
      let next;
      try { next = selector(state); }
      catch (error) {
        report(error, { phase: "selector", store: name });
        return;
      }
      let same;
      try { same = equals(next, previous); }
      catch (error) {
        report(error, { phase: "selector-equality", store: name });
        return;
      }
      if (same) return;
      const before = previous;
      previous = next;
      try { listener(next, before); }
      catch (error) { report(error, { phase: "selector-subscriber", store: name }); }
    });

    if (selectionOptions.immediate === true) {
      try { listener(previous, undefined); }
      catch (error) { report(error, { phase: "selector-subscriber", store: name }); }
    }
    return stop;
  }

  function update(name, updater) {
    const store = resolveStore(name);
    assertCallback(updater, "State update");
    if (typeof store.setState !== "function") {
      throw new TypeError("State store '" + name + "' is read-only; update requires setState(nextState)");
    }
    const nextState = updater(store.getState());
    if (nextState && typeof nextState.then === "function") {
      throw new TypeError("State updates must be synchronous; use an asynchronous operation outside the state updater");
    }
    store.setState(nextState);
    return store.getState();
  }

  function persist(name, persistenceOptions = {}) {
    const store = resolveStore(name);
    const persistence = attachStatePersistence(store, {
      ...persistenceOptions,
      onError: (error, context) => {
        report(error, { ...context, store: name });
        try { persistenceOptions.onError?.(error, context); } catch {}
      }
    });
    const stop = track(() => persistence.stop(), name);
    return Object.freeze({
      stop,
      clear: () => persistence.clear(),
      flush: () => persistence.flush(),
      get isActive() { return persistence.isActive; }
    });
  }

  function dispose() {
    for (const child of [...children]) child.dispose();
    for (const cleanup of [...cleanups]) cleanup();
  }

  const scope = Object.freeze({
    provide,
    inject,
    register,
    get: resolveStore,
    snapshot(name, selector = identity) {
      assertCallback(selector, "Selector");
      return selector(resolveStore(name).getState());
    },
    subscribe,
    select,
    update,
    persist,
    fork() {
      const child = createStateScope({ parent: scope, onError });
      children.add(child);
      child.onDispose(() => children.delete(child));
      return child;
    },
    onDispose(cleanup) {
      assertCallback(cleanup, "Disposal callback");
      return track(cleanup);
    },
    dispose,
    get onError() { return onError; }
  });

  return scope;
}
