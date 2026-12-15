import test from "node:test";
import assert from "node:assert/strict";
import { mountReactiveComponent } from "../src/reactive.js";
import { createStateScope } from "../src/state.js";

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

function setup() {
  const state = createStateScope();
  const store = createStore({ count: 0, name: "initial" });
  state.register("counter", store);
  return { state, store };
}

test("mounts with selected state and updates the renderer when the selection changes", async () => {
  const { state, store } = setup();
  const updates = [];
  let disposed = 0;
  const view = await mountReactiveComponent({
    renderer: {
      mount({ props }) {
        updates.push(["mount", props.count, props.label]);
        return {
          update(nextProps) { updates.push(["update", nextProps.count, nextProps.label]); },
          dispose() { disposed += 1; }
        };
      }
    },
    component: "Counter",
    root: {},
    state,
    props: { label: "Counter" },
    bindings: { count: { store: "counter", select: value => value.count } }
  });

  assert.deepEqual(updates[0], ["mount", 0, "Counter"]);
  store.setState({ count: 1, name: "one" });
  await view.flush();
  assert.deepEqual(updates.at(-1), ["update", 1, "Counter"]);

  await view.dispose();
  assert.equal(disposed, 1);
  assert.equal(store.listenerCount, 0);
});

test("setProps merges ordinary props while state bindings remain authoritative", async () => {
  const { state, store } = setup();
  const updates = [];
  const view = await mountReactiveComponent({
    renderer: {
      mount({ props }) {
        updates.push(props);
        return {
          update(nextProps) { updates.push(nextProps); },
          dispose() {}
        };
      }
    },
    component: "Counter",
    root: {},
    state,
    props: { label: "Before", count: -1 },
    bindings: { count: { store: "counter", select: value => value.count } }
  });

  await view.setProps({ label: "After" });
  assert.equal(updates.at(-1).label, "After");
  assert.equal(updates.at(-1).count, 0);
  store.setState({ count: 8, name: "eight" });
  await view.flush();
  assert.equal(updates.at(-1).count, 8);
  await view.dispose();
});

test("serializes asynchronous renderer updates and applies the latest queued state", async () => {
  const { state, store } = setup();
  const updates = [];
  let releaseUpdate;
  const view = await mountReactiveComponent({
    renderer: {
      mount() {
        return {
          async update(nextProps) {
            updates.push(nextProps.count);
            if (nextProps.count === 1) {
              await new Promise(resolve => { releaseUpdate = resolve; });
            }
          },
          dispose() {}
        };
      }
    },
    component: "Counter",
    root: {},
    state,
    bindings: { count: { store: "counter", select: value => value.count } }
  });

  store.setState({ count: 1, name: "one" });
  store.setState({ count: 2, name: "two" });
  assert.deepEqual(updates, [1]);
  releaseUpdate();
  await view.flush();
  assert.deepEqual(updates, [1, 2]);
  await view.dispose();
});

test("cleans subscriptions when renderer mounting fails", async () => {
  const { state, store } = setup();
  await assert.rejects(() => mountReactiveComponent({
    renderer: { mount() { throw new Error("mount failed"); } },
    component: "Counter",
    root: {},
    state,
    bindings: { count: { store: "counter", select: value => value.count } }
  }), /mount failed/);
  assert.equal(store.listenerCount, 0);
});

test("reports update and dispose failures without leaking subscriptions", async () => {
  const { state, store } = setup();
  const failures = [];
  const view = await mountReactiveComponent({
    renderer: {
      mount() {
        return {
          update() { throw new Error("update failed"); },
          dispose() { throw new Error("dispose failed"); }
        };
      }
    },
    component: "Counter",
    root: {},
    state,
    bindings: { count: { store: "counter", select: value => value.count } },
    onError(error, context) { failures.push([error.message, context.phase]); }
  });

  store.setState({ count: 1, name: "one" });
  await view.flush();
  await view.dispose();
  assert.deepEqual(failures, [["update failed", "update"], ["dispose failed", "dispose"]]);
  assert.equal(store.listenerCount, 0);
  assert.equal(view.isDisposed, true);
});
