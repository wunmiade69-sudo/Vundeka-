import { createContext, useCallback, useContext, useEffect, useState } from "./hooks.js";

function assertStoreName(name) {
  if (typeof name !== "string" || !name.trim()) {
    throw new TypeError("A non-empty state store name is required");
  }
}

function assertSelector(selector) {
  if (typeof selector !== "function") throw new TypeError("A state selector must be a function");
}

function assertStateScope(scope) {
  if (!scope || typeof scope.snapshot !== "function" ||
      typeof scope.select !== "function" || typeof scope.get !== "function" ||
      typeof scope.update !== "function") {
    throw new TypeError("StateProvider requires a Vundeka state scope");
  }
  return scope;
}

/**
 * Creates a context and component hooks for consuming a Vundeka state scope.
 *
 * Wrap a component subtree in StateProvider, then use useSelector() for
 * reactive reads, useStore() for imperative store access, and useUpdate()
 * for synchronous writes through the scope.
 */
export function createStateContext() {
  const context = createContext(null);

  function useStateScope() {
    const scope = useContext(context);
    if (!scope) {
      throw new Error("Vundeka state hooks require a StateProvider ancestor");
    }
    return assertStateScope(scope);
  }

  function useStore(name) {
    assertStoreName(name);
    return useStateScope().get(name);
  }

  function useSelector(name, selector, options = {}) {
    assertStoreName(name);
    assertSelector(selector);
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("Selector options must be an object");
    }
    const equals = options.equals ?? Object.is;
    if (typeof equals !== "function") throw new TypeError("Selector equality must be a function");

    const scope = useStateScope();
    const [selected, setSelected] = useState(() => scope.snapshot(name, selector));

    // The immediate selector delivery closes the render-to-subscribe gap:
    // if the store changes before this effect commits, the current value is
    // delivered as soon as the subscription is established.
    useEffect(
      () => scope.select(name, selector, setSelected, { equals, immediate: true }),
      [scope, name, selector, equals]
    );

    return selected;
  }

  function useUpdate(name) {
    assertStoreName(name);
    const scope = useStateScope();
    return useCallback(
      updater => scope.update(name, updater),
      [scope, name]
    );
  }

  return Object.freeze({
    Provider: context.Provider,
    useStateScope,
    useStore,
    useSelector,
    useUpdate
  });
}
