import { useCallback, useEffect, useRef, useState } from "./hooks.js";
import { createAsyncOperation } from "./operations.js";

/**
 * Exposes an asynchronous operation as reactive component state.
 * The executor follows the latest render; controller options are captured
 * once, and the controller is disposed when the component unmounts.
 */
export function useAsyncOperation(execute, options = {}) {
  if (typeof execute !== "function") {
    throw new TypeError("useAsyncOperation requires an executor function");
  }

  const executorRef = useRef(execute);

  const operationRef = useRef(null);
  if (operationRef.current === null) {
    operationRef.current = createAsyncOperation(
      (input, context) => executorRef.current(input, context),
      options
    );
  }

  const operation = operationRef.current;
  const [snapshot, setSnapshot] = useState(() => operation.getSnapshot());

  useEffect(() => {
    executorRef.current = execute;
  }, [execute]);

  useEffect(() => {
    let mounted = true;
    const unsubscribe = operation.subscribe(next => {
      if (mounted) setSnapshot(next);
    }, { immediate: true });

    return () => {
      mounted = false;
      unsubscribe();
      operation.dispose();
    };
  }, [operation]);

  const run = useCallback(input => operation.run(input), [operation]);
  const cancel = useCallback(reason => operation.cancel(reason), [operation]);
  const reset = useCallback(() => operation.reset(), [operation]);

  return Object.freeze({ ...snapshot, run, cancel, reset });
}
