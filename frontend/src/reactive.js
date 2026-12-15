import { createTypedBinding, parseTypedBindingInput, validateTypedBindingValue } from "./bindings.js";

function assertRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function assertFunction(value, label) {
  if (typeof value !== "function") throw new TypeError(label + " must be a function");
}

function report(onError, error, context) {
  try { onError(error, context); } catch {}
}

/**
 * Mounts a component through an explicit renderer adapter and keeps its props
 * synchronized with selected values from a Vundeka state scope.
 *
 * renderer.mount({ component, root, props, state }) must return a handle with
 * update(nextProps) and dispose() methods. Both methods may be asynchronous.
 */
export async function mountReactiveComponent(options = {}) {
  assertRecord(options, "Reactive component options");
  const {
    renderer,
    component,
    root,
    state,
    props = {},
    bindings = {},
    onError = () => {}
  } = options;

  if (!renderer || typeof renderer.mount !== "function") {
    throw new TypeError("A renderer adapter with mount(options) is required");
  }
  if (component === undefined || component === null) {
    throw new TypeError("A component is required");
  }
  if (!root || typeof root !== "object") throw new TypeError("A component mount root is required");
  if (!state || typeof state.snapshot !== "function" || typeof state.select !== "function") {
    throw new TypeError("A Vundeka state scope is required");
  }
  assertRecord(props, "Component props");
  assertRecord(bindings, "Component bindings");
  assertFunction(onError, "onError");

  let baseProps = { ...props };
  const values = {};
  const normalizedBindings = new Map();
  const changeHandlers = {};
  const unsubscribe = [];
  let handle = null;
  let disposed = false;
  let updating = false;
  let updatePending = false;
  let updateTask = Promise.resolve();
  let lastProps = Object.freeze({ ...baseProps });

  function buildProps() {
    return Object.freeze({ ...baseProps, ...values, ...changeHandlers });
  }

  function drainUpdates() {
    if (disposed || !handle || updating || !updatePending) return updateTask;

    updating = true;
    updateTask = (async () => {
      try {
        while (updatePending && !disposed) {
          updatePending = false;
          const nextProps = buildProps();
          lastProps = nextProps;
          try {
            await handle.update(nextProps);
          } catch (error) {
            report(onError, error, { phase: "update", component });
          }
        }
      } finally {
        updating = false;
        if (updatePending && !disposed) void drainUpdates();
      }
    })();
    return updateTask;
  }

  function requestUpdate() {
    if (disposed) return Promise.resolve();
    updatePending = true;
    return drainUpdates();
  }

  try {
    for (const [prop, sourceBinding] of Object.entries(bindings)) {
      if (!prop.trim()) throw new TypeError("Binding prop names must not be empty");
      assertRecord(sourceBinding, "Binding for " + prop);
      const binding = Object.hasOwn(sourceBinding, "type")
        ? createTypedBinding(sourceBinding)
        : sourceBinding;
      if (typeof binding.store !== "string" || !binding.store.trim()) {
        throw new TypeError("Binding " + prop + " requires a store name");
      }
      assertFunction(binding.select, "Binding selector for " + prop);
      if (binding.equals !== undefined) assertFunction(binding.equals, "Binding equality for " + prop);
      normalizedBindings.set(prop, binding);
    }

    // Typed writable bindings add a paired callback prop. The callback writes
    // through the state scope, so the store remains the single source of truth.
    for (const [prop, binding] of normalizedBindings) {
      if (binding.type !== undefined && typeof binding.update === "function") {
        const changeProp = binding.changeProp ?? ("on" + prop.charAt(0).toUpperCase() + prop.slice(1) + "Change");
        if (Object.hasOwn(baseProps, changeProp) || Object.hasOwn(changeHandlers, changeProp)) {
          throw new TypeError("Binding callback prop '" + changeProp + "' conflicts with an existing prop");
        }
        const context = Object.freeze({ store: binding.store, prop, type: binding.type, component });
        changeHandlers[changeProp] = input => {
          if (disposed) throw new Error("Cannot update a typed binding after its component is disposed");
          try {
            const value = parseTypedBindingInput(input, binding, context);
            return state.update(binding.store, currentState =>
              binding.update(currentState, value, context)
            );
          } catch (error) {
            report(onError, error, { phase: "binding-write", store: binding.store, prop, component });
            throw error;
          }
        };
      }
    }

    // Subscribe with immediate delivery so the selected value and listener are
    // established together before the renderer mounts. This avoids a snapshot/
    // subscription gap if the store changes while an asynchronous mount runs.
    for (const [prop, binding] of normalizedBindings) {
      let firstDelivery = true;
      let initialError = null;
      const context = Object.freeze({ store: binding.store, prop, type: binding.type, component });
      const stop = state.select(
        binding.store,
        binding.select,
        nextValue => {
          try {
            values[prop] = binding.type !== undefined
              ? validateTypedBindingValue(nextValue, binding, context)
              : nextValue;
          } catch (error) {
            if (firstDelivery) initialError = error;
            else report(onError, error, { phase: "binding-value", store: binding.store, prop, component });
          }
          const initial = firstDelivery;
          firstDelivery = false;
          if (!initial && !initialError) void requestUpdate();
        },
        { immediate: true, equals: binding.equals ?? Object.is }
      );
      if (typeof stop !== "function") {
        throw new TypeError("State selectors must return an unsubscribe function");
      }
      unsubscribe.push(stop);
      if (initialError) throw initialError;
    }

    lastProps = buildProps();
    const mounted = await renderer.mount({
      component,
      root,
      props: lastProps,
      state
    });

    if (!mounted || typeof mounted.update !== "function" || typeof mounted.dispose !== "function") {
      try { await mounted?.dispose?.(); } catch {}
      throw new TypeError("Renderer mount() must return update(nextProps) and dispose() methods");
    }

    handle = mounted;
    if (updatePending) await drainUpdates();

    return Object.freeze({
      setProps(nextProps) {
        if (disposed) throw new Error("Cannot update props after a reactive component is disposed");
        assertRecord(nextProps, "Next component props");
        baseProps = { ...baseProps, ...nextProps };
        return requestUpdate();
      },
      flush() {
        return drainUpdates();
      },
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        for (const stop of unsubscribe.splice(0).reverse()) {
          try { stop(); }
          catch (error) { report(onError, error, { phase: "unsubscribe", component }); }
        }
        try { await updateTask; }
        catch (error) { report(onError, error, { phase: "update-wait", component }); }
        const activeHandle = handle;
        handle = null;
        if (activeHandle) {
          try { await activeHandle.dispose(); }
          catch (error) { report(onError, error, { phase: "dispose", component }); }
        }
      },
      get props() { return lastProps; },
      get isDisposed() { return disposed; }
    });
  } catch (error) {
    disposed = true;
    for (const stop of unsubscribe.splice(0).reverse()) {
      try { stop(); }
      catch (cleanupError) { report(onError, cleanupError, { phase: "mount-cleanup", component }); }
    }
    throw error;
  }
}
