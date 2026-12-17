const CONTEXT_PROVIDER = Symbol.for("vundeka.context.provider");
let activeFrame = null;

function requireFrame(name) {
  if (!activeFrame) {
    throw new Error(name + " can only be called while a Vundeka component is rendering");
  }
  return activeFrame;
}

function sameDependencies(previous, next) {
  if (previous === undefined || next === undefined) return false;
  if (!Array.isArray(previous) || !Array.isArray(next)) {
    throw new TypeError("Hook dependencies must be an array or omitted");
  }
  return previous.length === next.length &&
    previous.every((value, index) => Object.is(value, next[index]));
}

function nextSlot(kind, create) {
  const frame = requireFrame(kind);
  const index = frame.index++;
  const previous = frame.hooks[index];
  if (previous && previous.kind !== kind) {
    throw new Error(
      "Hook order changed in component " + frame.instance.name +
      " at position " + (index + 1) + ": expected " + previous.kind + " but received " + kind
    );
  }
  frame.types.push(kind);
  const slot = previous ? { ...previous } : create();
  frame.draft[index] = slot;
  return { frame, index, slot };
}

function updateState(runtime, instance, index, action) {
  if (!runtime || runtime.isDisposed || !instance ||
      !instance.mounted || !runtime.hasInstance(instance)) return;
  if (activeFrame?.runtime === runtime) {
    throw new Error("A component cannot update state while rendering");
  }
  const current = instance.hooks[index];
  if (!current || current.kind !== "state") return;

  // Evaluate functional updates against the latest queued value, but leave the
  // committed hook slot untouched until the matching DOM transaction succeeds.
  let previousValue = current.value;
  for (const update of instance.pendingStateUpdates) {
    if (update.index === index) previousValue = update.value;
  }
  const value = typeof action === "function" ? action(previousValue) : action;
  if (Object.is(value, previousValue)) return;

  instance.pendingStateUpdates.push({ index, value });
  runtime.schedule();
}

export function useState(initialValue) {
  const { frame, index, slot } = nextSlot("state", () => ({
    kind: "state",
    value: typeof initialValue === "function" ? initialValue() : initialValue,
    set: null
  }));
  if (!slot.dispatch) {
    const dispatch = {
      runtime: frame.runtime,
      instance: frame.instance,
      index
    };
    slot.dispatch = dispatch;
    slot.set = action => {
      if (!dispatch.runtime || !dispatch.instance) return;
      updateState(dispatch.runtime, dispatch.instance, dispatch.index, action);
    };
  }
  return [slot.value, slot.set];
}

export function useEffect(effect, dependencies) {
  if (typeof effect !== "function") throw new TypeError("useEffect requires an effect function");
  if (dependencies !== undefined && !Array.isArray(dependencies)) {
    throw new TypeError("useEffect dependencies must be an array when provided");
  }
  const { slot } = nextSlot("effect", () => ({
    kind: "effect", create: effect, dependencies: undefined,
    cleanup: null, hasRun: false, pending: true
  }));
  const changed = !slot.hasRun || dependencies === undefined ||
    !sameDependencies(slot.dependencies, dependencies);
  slot.create = effect;
  slot.dependencies = dependencies === undefined ? undefined : [...dependencies];
  slot.pending = changed;
}

export function useMemo(factory, dependencies) {
  if (typeof factory !== "function") throw new TypeError("useMemo requires a factory function");
  if (dependencies !== undefined && !Array.isArray(dependencies)) {
    throw new TypeError("useMemo dependencies must be an array when provided");
  }
  const { slot } = nextSlot("memo", () => ({
    kind: "memo", value: undefined, dependencies: undefined, initialized: false
  }));
  if (!slot.initialized || dependencies === undefined ||
      !sameDependencies(slot.dependencies, dependencies)) {
    slot.value = factory();
    slot.dependencies = dependencies === undefined ? undefined : [...dependencies];
    slot.initialized = true;
  }
  return slot.value;
}

export function useCallback(callback, dependencies) {
  if (typeof callback !== "function") throw new TypeError("useCallback requires a function");
  return useMemo(() => callback, dependencies);
}

export function useRef(initialValue = null) {
  const { slot } = nextSlot("ref", () => ({ kind: "ref", value: { current: initialValue } }));
  return slot.value;
}

export function createContext(defaultValue) {
  const context = { id: Symbol("vundeka.context"), defaultValue };
  function Provider() {
    throw new Error("Context providers are rendered by the Vundeka DOM renderer");
  }
  Object.defineProperty(Provider, CONTEXT_PROVIDER, { value: context });
  context.Provider = Provider;
  return Object.freeze(context);
}

export function useContext(context) {
  if (!context || typeof context !== "object" || typeof context.id !== "symbol") {
    throw new TypeError("useContext requires a context returned by createContext()");
  }
  const { frame } = nextSlot("context", () => ({ kind: "context" }));
  return frame.contexts.has(context.id) ? frame.contexts.get(context.id) : context.defaultValue;
}

export function getContextProvider(type) {
  return typeof type === "function" ? type[CONTEXT_PROVIDER] ?? null : null;
}

function report(onError, error, context) {
  try { onError(error, context); } catch {}
}

function disposeInstance(instance, onError) {
  instance.mounted = false;
  for (let index = instance.hooks.length - 1; index >= 0; index -= 1) {
    const slot = instance.hooks[index];
    if (slot?.kind !== "effect" || typeof slot.cleanup !== "function") continue;
    const cleanup = slot.cleanup;
    slot.cleanup = null;
    try { cleanup(); }
    catch (error) { report(onError, error, { phase: "effect-cleanup", component: instance.name }); }
  }

  // Stale setters may be retained by user code. Disconnect them from the
  // renderer and release the hook slots that can retain large object graphs.
  for (const slot of instance.hooks) {
    if (slot?.kind === "state" && slot.dispatch) {
      slot.dispatch.runtime = null;
      slot.dispatch.instance = null;
    }
  }
  instance.pendingStateUpdates.length = 0;
  instance.hooks = [];
  instance.hookTypes = [];
  instance.type = null;
}

/**
 * Internal component-instance and hook runtime used by createDOMRenderer.
 * Each render is staged and only becomes observable after DOM reconciliation
 * succeeds. Component identity is supplied by the renderer's keyed tree path.
 */
export function createComponentRuntime(options = {}) {
  const schedule = typeof options.schedule === "function" ? options.schedule : () => {};
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  let instances = new Map();
  let pass = null;
  let disposed = false;

  function begin() {
    if (disposed) throw new Error("Component runtime is disposed");
    if (pass) throw new Error("A component render is already in progress");
    pass = {
      nextInstances: new Map(),
      drafts: new Map(),
      hookTypes: new Map(),
      stateUpdateCounts: new Map()
    };
  }

  function renderComponent(component, props, identity, contexts = new Map()) {
    if (!pass) throw new Error("begin() must be called before rendering components");
    if (typeof component !== "function") throw new TypeError("A component must be a function");
    const id = String(identity);
    let instance = instances.get(id);
    if (!instance || instance.type !== component) {
      instance = {
        id, type: component, name: component.displayName || component.name || "Anonymous",
        hooks: [], hookTypes: [], mounted: false, pendingStateUpdates: []
      };
    }
    if (pass.nextInstances.has(id)) {
      throw new Error("Duplicate component identity in rendered tree: " + id);
    }
    pass.nextInstances.set(id, instance);

    const draft = instance.hooks.map(slot => ({ ...slot }));
    const pendingStateUpdates = instance.pendingStateUpdates.slice();
    for (const update of pendingStateUpdates) {
      const slot = draft[update.index];
      if (slot?.kind === "state") slot.value = update.value;
    }
    const frame = {
      runtime: api,
      instance,
      hooks: draft,
      draft,
      index: 0,
      types: [],
      contexts: contexts instanceof Map ? contexts : new Map()
    };
    const previousFrame = activeFrame;
    activeFrame = frame;
    let output;
    try {
      output = component(props);
    } finally {
      activeFrame = previousFrame;
    }

    if (instance.mounted &&
        (instance.hookTypes.length !== frame.types.length ||
         instance.hookTypes.some((kind, index) => kind !== frame.types[index]))) {
      throw new Error("Hook order changed in component " + instance.name);
    }
    pass.drafts.set(instance, draft);
    pass.hookTypes.set(instance, frame.types);
    pass.stateUpdateCounts.set(instance, pendingStateUpdates.length);
    return output;
  }

  function commit(options = {}) {
    if (!pass) throw new Error("No component render is in progress");
    const runEffects = options?.runEffects !== false;
    const completed = pass;
    pass = null;

    const retained = new Set(completed.nextInstances.values());
    for (const previous of instances.values()) {
      if (!retained.has(previous)) disposeInstance(previous, onError);
    }

    for (const [instance, hooks] of completed.drafts) {
      instance.hooks = hooks;
      instance.hookTypes = completed.hookTypes.get(instance) ?? [];
      const appliedUpdates = completed.stateUpdateCounts.get(instance) ?? 0;
      if (appliedUpdates > 0) instance.pendingStateUpdates.splice(0, appliedUpdates);
      instance.mounted = true;
    }
    instances = completed.nextInstances;
    if (!runEffects) return;

    for (const instance of instances.values()) {
      for (const slot of instance.hooks) {
        if (slot?.kind !== "effect" || !slot.pending) continue;
        if (typeof slot.cleanup === "function") {
          const cleanup = slot.cleanup;
          slot.cleanup = null;
          try { cleanup(); }
          catch (error) { report(onError, error, { phase: "effect-cleanup", component: instance.name }); }
        }
        slot.pending = false;
        slot.hasRun = true;
        try {
          const cleanup = slot.create();
          if (typeof cleanup === "function") slot.cleanup = cleanup;
          else if (cleanup && typeof cleanup.then === "function") {
            Promise.resolve(cleanup).catch(error =>
              report(onError, error, { phase: "effect-async", component: instance.name })
            );
          }
        } catch (error) {
          report(onError, error, { phase: "effect", component: instance.name });
        }
      }
    }
  }

  function checkpoint() {
    if (!pass) throw new Error("A component render is required for a runtime checkpoint");
    return {
      nextInstances: new Map(pass.nextInstances),
      drafts: new Map(pass.drafts),
      hookTypes: new Map(pass.hookTypes),
      stateUpdateCounts: new Map(pass.stateUpdateCounts)
    };
  }

  function rollback(snapshot) {
    if (!pass || !snapshot ||
        !(snapshot.nextInstances instanceof Map) ||
        !(snapshot.drafts instanceof Map) ||
        !(snapshot.hookTypes instanceof Map) ||
        !(snapshot.stateUpdateCounts instanceof Map)) {
      throw new TypeError("Invalid component runtime checkpoint");
    }
    pass = {
      nextInstances: new Map(snapshot.nextInstances),
      drafts: new Map(snapshot.drafts),
      hookTypes: new Map(snapshot.hookTypes),
      stateUpdateCounts: new Map(snapshot.stateUpdateCounts)
    };
  }

  function abort() {
    pass = null;
  }

  function dispose() {
    if (disposed) return;
    abort();
    disposed = true;
    for (const instance of [...instances.values()].reverse()) disposeInstance(instance, onError);
    instances.clear();
  }

  const api = Object.freeze({
    begin,
    renderComponent,
    checkpoint,
    rollback,
    commit,
    abort,
    dispose,
    schedule,
    hasInstance(instance) { return instances.get(instance.id) === instance; },
    get isDisposed() { return disposed; },
    get componentCount() { return instances.size; }
  });

  return api;
}
