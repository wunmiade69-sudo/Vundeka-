function assertFunction(value, label) {
  if (typeof value !== "function") throw new TypeError(label + " must be a function");
}

function normalizeError(value, fallback = "Asynchronous operation failed") {
  if (value instanceof Error) return value;
  return new Error(value === undefined ? fallback : String(value));
}

function abortError(reason = "Operation cancelled") {
  const error = new Error(reason);
  error.name = "AbortError";
  return error;
}

/**
 * Creates a cancellable, observable asynchronous operation.
 * New runs supersede old runs; stale results cannot overwrite newer state.
 */
export function createAsyncOperation(execute, options = {}) {
  assertFunction(execute, "Async operation executor");
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Async operation options must be an object");
  }
  const timeoutMs = options.timeoutMs ?? 0;
  const initialData = options.initialData ?? null;
  const onError = options.onError ?? (() => {});
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 600000) {
    throw new RangeError("Async operation timeout must be between 0 and 600000 milliseconds");
  }
  assertFunction(onError, "Async operation onError");

  let snapshot = Object.freeze({
    status: "idle", data: initialData, error: null,
    attempt: 0, startedAt: null, finishedAt: null
  });
  let active = null;
  let disposed = false;
  const listeners = new Set();

  function report(error, context) {
    try { onError(error, context); } catch {}
  }

  function publish(next) {
    snapshot = Object.freeze(next);
    for (const listener of [...listeners]) {
      try { listener(snapshot); }
      catch (error) { report(error, { phase: "subscriber", attempt: snapshot.attempt }); }
    }
    return snapshot;
  }

  function stopActive(reason, publishCancelled = false) {
    const current = active;
    if (!current) return false;
    active = null;
    if (publishCancelled) {
      publish({ ...snapshot, status: "cancelled", error: abortError(reason), finishedAt: Date.now() });
    }
    current.controller.abort(abortError(reason));
    return true;
  }

  function run(input) {
    if (disposed) throw new Error("Cannot run a disposed async operation");
    stopActive("Superseded by a newer operation");
    const controller = new AbortController();
    const attempt = snapshot.attempt + 1;
    const startedAt = Date.now();
    const record = { controller, attempt };
    active = record;

    publish({
      status: "pending", data: snapshot.data, error: null,
      attempt, startedAt, finishedAt: null
    });

    let timeout = null;
    let removeAbortListener = () => {};
    const aborted = new Promise((_, reject) => {
      const onAbort = () => reject(normalizeError(controller.signal.reason, "Operation cancelled"));
      if (controller.signal.aborted) onAbort();
      else {
        controller.signal.addEventListener("abort", onAbort, { once: true });
        removeAbortListener = () => controller.signal.removeEventListener("abort", onAbort);
      }
    });
    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        const error = new Error("Async operation timed out after " + timeoutMs + "ms");
        error.name = "TimeoutError";
        controller.abort(error);
      }, timeoutMs);
    }

    const work = Promise.resolve().then(() => {
      if (controller.signal.aborted) {
        throw normalizeError(controller.signal.reason, "Operation cancelled");
      }
      return execute(input, Object.freeze({
        signal: controller.signal, attempt, previousData: snapshot.data
      }));
    });

    return Promise.race([work, aborted]).then(data => {
      if (active === record && !disposed) {
        active = null;
        publish({ status: "success", data, error: null, attempt, startedAt, finishedAt: Date.now() });
      }
      return data;
    }).catch(value => {
      const error = normalizeError(value);
      if (active === record && !disposed) {
        active = null;
        publish({
          ...snapshot,
          status: error.name === "AbortError" ? "cancelled" : "error",
          error,
          finishedAt: Date.now()
        });
      }
      throw error;
    }).finally(() => {
      if (timeout !== null) clearTimeout(timeout);
      removeAbortListener();
    });
  }

  function cancel(reason = "Operation cancelled") {
    if (disposed) return false;
    return stopActive(String(reason), true);
  }

  function reset() {
    if (disposed) throw new Error("Cannot reset a disposed async operation");
    stopActive("Operation reset");
    publish({
      status: "idle", data: initialData, error: null,
      attempt: snapshot.attempt, startedAt: null, finishedAt: null
    });
  }

  function subscribe(listener, subscribeOptions = {}) {
    if (disposed) throw new Error("Cannot subscribe to a disposed async operation");
    assertFunction(listener, "Async operation subscriber");
    listeners.add(listener);
    if (subscribeOptions.immediate === true) {
      try { listener(snapshot); }
      catch (error) { report(error, { phase: "subscriber", attempt: snapshot.attempt }); }
    }
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners.delete(listener);
    };
  }

  function dispose() {
    if (disposed) return;
    stopActive("Operation disposed");
    disposed = true;
    publish({ ...snapshot, status: "disposed", error: null, finishedAt: Date.now() });
    listeners.clear();
  }

  return Object.freeze({
    run, cancel, reset, subscribe, dispose,
    getSnapshot() { return snapshot; },
    get isDisposed() { return disposed; },
    get isRunning() { return snapshot.status === "pending"; }
  });
}
