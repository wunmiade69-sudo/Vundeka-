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
 * The loader receives { signal, props, attempt } and must resolve to a function
 * component or a module whose default export is a function component.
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

  function AsyncComponent(props = {}) {
    const [state, setState] = useState(() => ({
      status: "loading", component: null, error: null, attempt: 0
    }));

    useEffect(() => {
      const controller = new AbortController();
      let active = true;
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
          error: error instanceof Error ? error : new Error(String(error))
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
          attempt: state.attempt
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
            error: null
          }));
        })
        .catch(fail);

      return () => {
        active = false;
        if (timeout !== null) clearTimeout(timeout);
        controller.abort();
      };
    }, [state.attempt]);

    const retry = () => {
      setState(previous => ({
        status: "loading",
        component: null,
        error: null,
        attempt: previous.attempt + 1
      }));
    };

    if (state.status === "resolved" && state.component) {
      return h(state.component, props);
    }

    if (state.status === "error") {
      return fallbackValue(options.error, {
        error: state.error,
        retry,
        props,
        attempt: state.attempt
      }, h("div", {
        role: "alert",
        "aria-live": "assertive",
        className: "vdk-async-error"
      }, "This section could not be loaded."), "Async component error fallback");
    }

    return fallbackValue(options.loading, {
      props,
      attempt: state.attempt,
      retry
    }, h("span", {
      role: "status",
      "aria-live": "polite",
      className: "vdk-async-loading"
    }, "Loading…"), "Async component loading fallback");
  }

  Object.defineProperties(AsyncComponent, {
    displayName: { value: options.name ?? "AsyncComponent" },
    [ASYNC_COMPONENT]: { value: true }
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
  return typeof component === "function" && component[ASYNC_COMPONENT] === true;
}
