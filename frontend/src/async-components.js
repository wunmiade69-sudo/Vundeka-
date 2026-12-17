import { h, Fragment, isVNode } from "./vdom.js";
import { useEffect, useState } from "./hooks.js";

const ERROR_BOUNDARY = Symbol.for("vundeka.error-boundary");
const ASYNC_COMPONENT = Symbol.for("vundeka.async-component");

function renderable(value, label) {
  if (value === null || value === undefined || typeof value === "boolean") {
    return h(Fragment, {});
  }
  if (isVNode(value) || (value && (value.nodeType === 1 || value.nodeType === 3))) {
    return h(Fragment, {}, value);
  }
  if (["string", "number", "bigint"].includes(typeof value)) {
    return h(Fragment, {}, String(value));
  }
  throw new TypeError(label + " must return a Vundeka node, DOM node, text, or null");
}

function fallbackValue(value, payload, defaultValue, label) {
  const selected = value === undefined ? defaultValue : value;
  return renderable(typeof selected === "function" ? selected(payload) : selected, label);
}

/**
 * Defines a lazy component backed by a dynamic import or asynchronous loader.
 * The loader receives { signal, props, attempt, resourceKey } and must resolve
 * to a function component or a module whose default export is a function component.
 * When options.loadKey is provided, changing its result aborts the previous load.
 */
export function createAsyncComponent(loader, options = {}) {
  if (typeof loader !== "function") throw new TypeError("Async component loader must be a function");
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Async component options must be an object");
  }
  const timeoutMs = options.timeoutMs ?? options.timeout ?? 0;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 600000) {
    throw new RangeError("Async component timeout must be between 0 and 600000 milliseconds");
  }
  if (options.loadKey !== undefined && typeof options.loadKey !== "function") {
    throw new TypeError("Async component loadKey must be a function when provided");
  }

  function AsyncComponent(props = {}) {
    const resourceKey = typeof options.loadKey === "function"
      ? options.loadKey(props)
      : undefined;
    if (resourceKey !== null && resourceKey !== undefined &&
        typeof resourceKey.then === "function") {
      throw new TypeError("Async component loadKey must return a synchronous value");
    }

    const [state, setState] = useState(() => ({
      status: "loading", component: null, error: null, attempt: 0, resourceKey
    }));

    useEffect(() => {
      const controller = new AbortController();
      let active = true;

      if (!Object.is(state.resourceKey, resourceKey)) {
        setState(previous => ({
          ...previous,
          status: "loading",
          component: null,
          error: null,
          resourceKey
        }));
      }
      let settled = false;
      let timeout = null;

      const fail = error => {
        if (!active || settled) return;
        settled = true;
        if (timeout !== null) clearTimeout(timeout);
        controller.abort();
        setState(previous => ({
          ...previous,
          status: "error",
          component: null,
          error: error instanceof Error ? error : new Error(String(error)),
          resourceKey
        }));
      };

      if (timeoutMs > 0) {
        timeout = setTimeout(() => {
          fail(new Error("Async component loading timed out after " + timeoutMs + "ms"));
        }, timeoutMs);
      }

      Promise.resolve()
        .then(() => loader({
          signal: controller.signal,
          props,
          attempt: state.attempt,
          resourceKey
        }))
        .then(moduleValue => {
          if (!active || settled || controller.signal.aborted) return;
          const component = typeof moduleValue === "function"
            ? moduleValue
            : moduleValue?.default ?? moduleValue?.component;
          if (typeof component !== "function") {
            throw new TypeError("Async component loader must resolve to a function component or default export");
          }
          settled = true;
          if (timeout !== null) clearTimeout(timeout);
          setState(previous => ({
            ...previous,
            status: "resolved",
            component,
            error: null,
            resourceKey
          }));
        })
        .catch(fail);

      return () => {
        active = false;
        if (timeout !== null) clearTimeout(timeout);
        controller.abort();
      };
    }, [state.attempt, resourceKey]);

    const retry = () => {
      setState(previous => ({
        status: "loading",
        component: null,
        error: null,
        attempt: previous.attempt + 1,
        resourceKey
      }));
    };

    const currentState = Object.is(state.resourceKey, resourceKey)
      ? state
      : { ...state, status: "loading", component: null, error: null };

    if (currentState.status === "resolved" && currentState.component) {
      return h(currentState.component, props);
    }

    if (currentState.status === "error") {
      return fallbackValue(options.error, {
        error: currentState.error,
        retry,
        props,
        attempt: currentState.attempt,
        resourceKey
      }, h("div", {
        role: "alert",
        "aria-live": "assertive",
        className: "vdk-async-error"
      }, "This section could not be loaded."), "Async component error fallback");
    }

    return fallbackValue(options.loading, {
      props,
      attempt: currentState.attempt,
      resourceKey,
      retry
    }, h("span", {
      role: "status",
      "aria-live": "polite",
      className: "vdk-async-loading"
    }, "Loading…"), "Async component loading fallback");
  }

  Object.defineProperties(AsyncComponent, {
    displayName: { value: options.name ?? "AsyncComponent" },
    [ASYNC_COMPONENT]: {
      value: Object.freeze({
        loader,
        options,
        hasErrorFallback: options.error !== undefined,
        renderErrorFallback(payload) {
          return fallbackValue(options.error, payload, h("div", {
            role: "alert",
            "aria-live": "assertive",
            className: "vdk-async-error"
          }, "This section could not be loaded."), "Async component error fallback");
        }
      })
    }
  });
  return AsyncComponent;
}

/** A renderer primitive that catches errors from its descendant VNode tree. */
export function ErrorBoundary() {
  throw new Error("ErrorBoundary is a renderer primitive and must be used with h(ErrorBoundary, ...)");
}
Object.defineProperty(ErrorBoundary, ERROR_BOUNDARY, { value: true });

export function isErrorBoundary(component) {
  return typeof component === "function" && component[ERROR_BOUNDARY] === true;
}

export function renderBoundaryFallback(fallback, payload, documentRef) {
  const defaultValue = h("div", {
    role: "alert",
    "aria-live": "assertive",
    className: "vdk-error-boundary"
  }, "Something went wrong while rendering this section.");
  const result = fallbackValue(
    fallback,
    payload,
    defaultValue,
    "Error boundary fallback"
  );
  return result;
}

export function isAsyncComponent(component) {
  return Boolean(getAsyncComponentDefinition(component));
}

/** Internal server-rendering metadata for a lazy component. */
export function getAsyncComponentDefinition(component) {
  if (typeof component !== "function") return null;
  const definition = component[ASYNC_COMPONENT];
  return definition && typeof definition.loader === "function" ? definition : null;
}
