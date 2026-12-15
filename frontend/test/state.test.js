import test from "node:test";
import assert from "node:assert/strict";
import { attachStatePersistence, createStateScope } from "../src/state.js";

function createStore(initialState) {
  let state = initialState;
  const listeners = new Set();
  return {
    getState() { return state; },
    setState(next) {
      state = typeof next === "function" ? next(state) : next;
      for (const listener of [...listeners]) listener(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() { return listeners.size; }
  };
}

function createStorage() {
  const entries = new Map();
  return {
    getItem(key) { return entries.has(key) ? entries.get(key) : null; },
    setItem(key, value) { entries.set(key, String(value)); },
    removeItem(key) { entries.delete(key); },
    entries
  };
}

test("registers existing stores and exposes snapshots without owning their mutations", () => {
  const scope = createStateScope();
  const store = createStore({ count: 2 });
  const unregister = scope.register("counter", store);
  assert.deepEqual(scope.snapshot("counter"), { count: 2 });
  store.setState({ count: 3 });
  assert.equal(scope.snapshot("counter", state => state.count), 3);
  unregister();
  assert.throws(() => scope.get("counter"), /Unknown Vundeka state store/);
});

test("subscribes to an existing store and disposes subscriptions with the scope", () => {
  const scope = createStateScope();
  const store = createStore({ count: 0 });
  scope.register("counter", store);
  const values = [];
  scope.subscribe("counter", state => values.push(state.count));
  store.setState({ count: 1 });
  assert.deepEqual(values, [1]);
  assert.equal(store.listenerCount, 1);
  scope.dispose();
  assert.equal(store.listenerCount, 0);
  store.setState({ count: 2 });
  assert.deepEqual(values, [1]);
});

test("derived selectors only notify when the selected value changes", () => {
  const scope = createStateScope();
  const store = createStore({ count: 1, label: "A" });
  scope.register("counter", store);
  const changes = [];
  scope.select("counter", state => state.count % 2, (next, previous) => {
    changes.push([next, previous]);
  });
  store.setState({ count: 3, label: "B" });
  store.setState({ count: 4, label: "B" });
  assert.deepEqual(changes, [[0, 1]]);
});

test("selector supports immediate delivery and custom equality", () => {
  const scope = createStateScope();
  const store = createStore({ ids: [1] });
  scope.register("items", store);
  const changes = [];
  scope.select("items", state => state.ids, value => changes.push(value.length), {
    immediate: true,
    equals: (a, b) => a.length === b.length
  });
  store.setState({ ids: [2] });
  store.setState({ ids: [2, 3] });
  assert.deepEqual(changes, [1, 2]);
});

test("provider values inherit into child view scopes and can be overridden locally", () => {
  const appScope = createStateScope();
  const token = Symbol("service");
  const service = { name: "application-service" };
  appScope.provide(token, service);
  const viewScope = appScope.fork();
  assert.equal(viewScope.inject(token), service);
  const local = { name: "view-service" };
  viewScope.provide(token, local);
  assert.equal(viewScope.inject(token), local);
  assert.equal(appScope.inject(token), service);
  viewScope.dispose();
});

test("unregistering a store disposes only its own tracked subscriptions", () => {
  const scope = createStateScope();
  const first = createStore(0);
  const second = createStore(0);
  const unregister = scope.register("first", first);
  scope.register("second", second);
  scope.subscribe("first", () => {});
  scope.subscribe("second", () => {});
  unregister();
  assert.equal(first.listenerCount, 0);
  assert.equal(second.listenerCount, 1);
});

test("persists only the selected state and restores through an explicit adapter", () => {
  const storage = createStorage();
  const first = createStore({ count: 1, accessToken: "never-persist" });
  const firstErrors = [];
  const firstPersistence = attachStatePersistence(first, {
    key: "demo-state",
    storage,
    version: 2,
    select: state => ({ count: state.count }),
    restore() {},
    onError(error, context) { firstErrors.push(context.phase); }
  });
  first.setState({ count: 7, accessToken: "still-private" });
  const saved = JSON.parse(storage.getItem("demo-state"));
  assert.deepEqual(saved, { version: 2, data: { count: 7 } });
  assert.deepEqual(firstErrors, []);
  firstPersistence.stop();

  const second = createStore({ count: 0, accessToken: null });
  const restored = [];
  const secondPersistence = attachStatePersistence(second, {
    key: "demo-state",
    storage,
    version: 2,
    restore(data) {
      restored.push(data);
      second.setState(state => ({ ...state, ...data }));
    },
    select: state => ({ count: state.count })
  });
  assert.deepEqual(restored, [{ count: 7 }]);
  assert.equal(second.getState().count, 7);
  secondPersistence.stop();
});

test("persistence does not hydrate mismatched versions and can clear its key", () => {
  const storage = createStorage();
  storage.setItem("versioned", JSON.stringify({ version: 1, data: { count: 99 } }));
  const store = createStore({ count: 4 });
  const errors = [];
  const persistence = attachStatePersistence(store, {
    key: "versioned",
    storage,
    version: 2,
    restore(data) { store.setState(data); },
    onError(error, context) { errors.push(context.phase); }
  });
  assert.equal(store.getState().count, 4);
  assert.deepEqual(errors, []);
  persistence.clear();
  assert.equal(storage.getItem("versioned"), null);
  persistence.stop();
});

test("state scope persistence is disposed with its store scope", () => {
  const scope = createStateScope();
  const store = createStore({ count: 1 });
  scope.register("counter", store);
  const storage = createStorage();
  scope.persist("counter", {
    key: "counter-state",
    storage,
    restore(data) { store.setState(data); }
  });
  assert.equal(store.listenerCount, 1);
  scope.dispose();
  assert.equal(store.listenerCount, 0);
});

test("persistence errors are reported and do not break future store updates", () => {
  const store = createStore({ count: 1 });
  const errors = [];
  const persistence = attachStatePersistence(store, {
    key: "broken",
    storage: {
      getItem() { return null; },
      setItem() { throw new Error("storage unavailable"); },
      removeItem() {}
    },
    restore() {},
    onError(error, context) { errors.push([error.message, context.phase]); }
  });
  store.setState({ count: 2 });
  assert.deepEqual(errors, [["storage unavailable", "write"]]);
  persistence.stop();
});
