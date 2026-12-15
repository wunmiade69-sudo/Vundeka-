import test from "node:test";
import assert from "node:assert/strict";
import { createTypedBinding } from "../src/bindings.js";
import { mountReactiveComponent } from "../src/reactive.js";
import { createStateScope } from "../src/state.js";

function createStore(initialState) {
  let currentState = initialState;
  const listeners = new Set();
  return {
    getState() { return currentState; },
    setState(nextState) {
      currentState = typeof nextState === "function" ? nextState(currentState) : nextState;
      for (const listener of [...listeners]) listener(currentState);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() { return listeners.size; }
  };
}

function setup(initialState = { name: "Ada", age: 36 }) {
  const state = createStateScope();
  const store = createStore(initialState);
  state.register("profile", store);
  return { state, store };
}

function rendererHarness() {
  const history = [];
  return {
    history,
    renderer: {
      mount({ props }) {
        history.push({ phase: "mount", props });
        return {
          update(nextProps) { history.push({ phase: "update", props: nextProps }); },
          dispose() { history.push({ phase: "dispose" }); }
        };
      }
    }
  };
}

test("createTypedBinding validates its declared type and callbacks", () => {
  const binding = createTypedBinding({
    store: "profile",
    select: profile => profile.age,
    type: "integer",
    update: (profile, age) => ({ ...profile, age })
  });
  assert.equal(binding.type, "integer");
  assert.equal(Object.isFrozen(binding), true);
  assert.throws(() => createTypedBinding({ store: "profile", select: value => value, type: "float" }), /Unsupported binding type/);
  assert.throws(() => createTypedBinding({ store: "profile", select: value => value, type: "number", update: true }), /state updater/i);
  assert.throws(() => createTypedBinding({ store: "profile", select: value => value, type: "string", changeProp: "onNameChange" }), /requires an update/);
});

test("state scope update commits synchronous next state through the registered store", () => {
  const { state, store } = setup();
  const next = state.update("profile", current => ({ ...current, age: 37 }));
  assert.equal(next.age, 37);
  assert.equal(store.getState().age, 37);
  assert.throws(() => state.update("profile", async current => current), /must be synchronous/);
  assert.equal(store.getState().age, 37);
});

test("state scope update rejects a registered read-only store", () => {
  const state = createStateScope();
  state.register("readonly", {
    getState() { return 1; },
    subscribe() { return () => {}; }
  });
  assert.throws(() => state.update("readonly", value => value + 1), /read-only/);
});

test("two-way typed binding parses input and commits the next selected value", async () => {
  const { state, store } = setup();
  const { renderer, history } = rendererHarness();
  const view = await mountReactiveComponent({
    renderer,
    component: "ProfileEditor",
    root: {},
    state,
    bindings: {
      age: createTypedBinding({
        store: "profile",
        select: profile => profile.age,
        type: "integer",
        update: (profile, age) => ({ ...profile, age })
      })
    }
  });

  assert.equal(history[0].props.age, 36);
  assert.equal(typeof history[0].props.onAgeChange, "function");
  history[0].props.onAgeChange({ currentTarget: { type: "number", value: "41" } });
  assert.equal(store.getState().age, 41);
  await view.flush();
  assert.equal(history.at(-1).props.age, 41);
  await view.dispose();
  assert.equal(store.listenerCount, 0);
});

test("typed binding rejects invalid numeric input without changing store state", async () => {
  const { state, store } = setup();
  const failures = [];
  const { renderer, history } = rendererHarness();
  const view = await mountReactiveComponent({
    renderer,
    component: "ProfileEditor",
    root: {},
    state,
    bindings: {
      age: createTypedBinding({
        store: "profile",
        select: profile => profile.age,
        type: "integer",
        validate: age => age >= 0 && age <= 130 || "Age must be between 0 and 130.",
        update: (profile, age) => ({ ...profile, age })
      })
    },
    onError(error, context) { failures.push([error.message, context.phase]); }
  });

  assert.throws(
    () => history[0].props.onAgeChange({ currentTarget: { type: "number", value: "41.5" } }),
    /expected integer/
  );
  assert.equal(store.getState().age, 36);
  assert.throws(
    () => history[0].props.onAgeChange({ currentTarget: { type: "number", value: "131" } }),
    /Age must be between 0 and 130/
  );
  assert.equal(store.getState().age, 36);
  assert.deepEqual(failures.map(failure => failure[1]), ["binding-write", "binding-write"]);
  await view.dispose();
});

test("typed bindings validate initial state before renderer mount and release subscriptions", async () => {
  const { state, store } = setup({ name: "Ada", age: "36" });
  const { renderer, history } = rendererHarness();
  await assert.rejects(() => mountReactiveComponent({
    renderer,
    component: "ProfileEditor",
    root: {},
    state,
    bindings: {
      age: createTypedBinding({
        store: "profile",
        select: profile => profile.age,
        type: "integer"
      })
    }
  }), /expected integer/);
  assert.equal(history.length, 0);
  assert.equal(store.listenerCount, 0);
});

test("invalid external store values are reported and do not reach the component", async () => {
  const { state, store } = setup();
  const failures = [];
  const { renderer, history } = rendererHarness();
  const view = await mountReactiveComponent({
    renderer,
    component: "ProfileEditor",
    root: {},
    state,
    bindings: {
      age: createTypedBinding({
        store: "profile",
        select: profile => profile.age,
        type: "integer"
      })
    },
    onError(error, context) { failures.push([error.message, context.phase]); }
  });

  store.setState({ name: "Ada", age: 36.5 });
  await view.flush();
  assert.equal(history.at(-1).props.age, 36);
  assert.deepEqual(failures.map(failure => failure[1]), ["binding-value"]);
  store.setState({ name: "Ada", age: 37 });
  await view.flush();
  assert.equal(history.at(-1).props.age, 37);
  await view.dispose();
});

test("nullable bindings accept null but continue rejecting undefined", async () => {
  const { state } = setup({ name: null, age: 36 });
  const { renderer, history } = rendererHarness();
  const view = await mountReactiveComponent({
    renderer,
    component: "ProfileEditor",
    root: {},
    state,
    bindings: {
      name: createTypedBinding({
        store: "profile",
        select: profile => profile.name,
        type: "string",
        nullable: true
      })
    }
  });
  assert.equal(history[0].props.name, null);
  await view.dispose();

  const invalid = setup({ name: undefined, age: 36 });
  await assert.rejects(() => mountReactiveComponent({
    renderer,
    component: "ProfileEditor",
    root: {},
    state: invalid.state,
    bindings: {
      name: createTypedBinding({
        store: "profile",
        select: profile => profile.name,
        type: "string",
        nullable: true
      })
    }
  }), /does not accept undefined/);
  assert.equal(invalid.store.listenerCount, 0);
});
