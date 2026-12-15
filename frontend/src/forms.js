const UNSAFE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

function assertFunction(value, label, optional = false) {
  if (optional && value === undefined) return;
  if (typeof value !== "function") throw new TypeError(label + " must be a function");
}

function assertRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + " must be a plain object");
  }
}

function pathParts(path) {
  if (typeof path !== "string" || !path.trim()) throw new TypeError("Field name must be a non-empty path");
  const parts = path.split(".");
  if (parts.some(part => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(part) || UNSAFE_SEGMENTS.has(part))) {
    throw new TypeError("Field path contains an invalid or unsafe segment: " + path);
  }
  return parts;
}

function cloneValue(value, seen = new WeakMap()) {
  if (value === null || ["string", "number", "boolean", "undefined"].includes(typeof value)) return value;
  if (typeof value !== "object") throw new TypeError("Form values must contain only JSON-like data");
  if (seen.has(value)) throw new TypeError("Form values must not contain cycles");

  if (Array.isArray(value)) {
    const output = [];
    seen.set(value, output);
    for (const item of value) output.push(cloneValue(item, seen));
    seen.delete(value);
    return output;
  }

  assertRecord(value, "Form value");
  const output = Object.create(null);
  seen.set(value, output);
  for (const [key, item] of Object.entries(value)) {
    if (UNSAFE_SEGMENTS.has(key)) throw new TypeError("Unsafe form value key: " + key);
    output[key] = cloneValue(item, seen);
  }
  seen.delete(value);
  return output;
}

function freezeValue(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) freezeValue(item);
  return Object.freeze(value);
}

function getPath(value, parts) {
  let current = value;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = current[part];
  }
  return current;
}

function setPath(value, parts, nextValue) {
  const root = cloneValue(value);
  let current = root;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    if (!current[part] || typeof current[part] !== "object" || Array.isArray(current[part])) {
      current[part] = Object.create(null);
    }
    current = current[part];
  }
  current[parts.at(-1)] = cloneValue(nextValue);
  return root;
}

function equalValue(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(key => Object.hasOwn(right, key) && equalValue(left[key], right[key]));
}

function isEmpty(value) {
  return value === undefined || value === null || value === "" || value === false ||
    (Array.isArray(value) && value.length === 0);
}

function normalizeError(value) {
  if (value === undefined || value === null || value === false || value === true || value === "") return null;
  if (Array.isArray(value)) return value.map(String).filter(Boolean).join(" ");
  if (typeof value === "string") return value;
  throw new TypeError("Validators must return a string, an array of messages, or no error");
}

function flattenErrors(value, prefix = "", output = new Map()) {
  if (value === undefined || value === null) return output;
  if (typeof value === "string") {
    if (value) output.set(prefix || "__form", value);
    return output;
  }
  assertRecord(value, "Validation errors");
  for (const [key, nested] of Object.entries(value)) {
    if (UNSAFE_SEGMENTS.has(key)) throw new TypeError("Unsafe validation error path");
    const path = prefix ? prefix + "." + key : key;
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      flattenErrors(nested, path, output);
    } else {
      const message = normalizeError(nested);
      if (message) output.set(path, message);
    }
  }
  return output;
}

function fieldSnapshot(name, values, initialValues, errors, touched, validating) {
  const parts = pathParts(name);
  const value = getPath(values, parts);
  return Object.freeze({
    name,
    value,
    error: errors.get(name) ?? null,
    touched: touched.has(name),
    dirty: !equalValue(value, getPath(initialValues, parts)),
    validating: validating.has(name),
    valid: !errors.has(name)
  });
}

/**
 * A framework-neutral form controller with nested values, field registration,
 * synchronous/asynchronous validation, server errors, submit lifecycle and
 * explicit disposal. Validators may return a message or no error.
 */
export function createForm(options = {}) {
  assertRecord(options, "Form options");
  const initialSeed = options.initialValues ?? {};
  assertRecord(initialSeed, "Initial values");
  const initialValues = cloneValue(initialSeed);
  const validateAll = options.validate;
  const onSubmit = options.onSubmit;
  const onError = options.onError ?? (() => {});
  assertFunction(validateAll, "validate", true);
  assertFunction(onSubmit, "onSubmit", true);
  assertFunction(onError, "onError");

  let values = cloneValue(initialValues);
  const fields = new Map();
  const errors = new Map();
  const touched = new Set();
  const validating = new Set();
  const listeners = new Set();
  let isSubmitting = false;
  let submitCount = 0;
  let status = "idle";
  let formError = null;
  let validationController = null;
  let submitController = null;
  let validationVersion = 0;
  let disposed = false;

  function report(error, context) {
    try { onError(error, context); } catch {}
  }

  function assertActive() {
    if (disposed) throw new Error("Form has been disposed");
  }

  function makeSnapshot() {
    const fieldStates = Object.create(null);
    for (const name of fields.keys()) {
      fieldStates[name] = fieldSnapshot(name, values, initialValues, errors, touched, validating);
    }
    const errorStates = Object.create(null);
    for (const [name, message] of errors) errorStates[name] = message;

    return freezeValue({
      values: cloneValue(values),
      fields: fieldStates,
      errors: errorStates,
      formError,
      isDirty: !equalValue(values, initialValues),
      isValid: errors.size === 0 && formError === null,
      isValidating: validating.size > 0,
      isSubmitting,
      submitCount,
      status
    });
  }

  function notify(reason) {
    const snapshot = makeSnapshot();
    for (const listener of [...listeners]) {
      try { listener(snapshot, Object.freeze({ reason })); }
      catch (error) { report(error, { phase: "subscriber", reason }); }
    }
  }

  function getValue(name) {
    return getPath(values, pathParts(name));
  }

  function setValue(name, nextValue, setOptions = {}) {
    assertActive();
    const parts = pathParts(name);
    const field = fields.get(name);
    const normalized = field?.normalize ? field.normalize(nextValue, { name, form: api }) : nextValue;
    validationController?.abort();
    validationController = null;
    validationVersion += 1;
    for (const activeField of fields.values()) {
      activeField.controller?.abort();
      activeField.controller = null;
      activeField.validationVersion += 1;
    }
    validating.clear();
    values = setPath(values, parts, normalized);
    if (errors.has(name)) errors.delete(name);
    if (formError) formError = null;
    status = "editing";
    notify("value");
    if (setOptions.validate === true) return validateField(name);
    return Promise.resolve(true);
  }

  function setError(name, message) {
    assertActive();
    if (name === "__form") {
      formError = normalizeError(message);
    } else {
      pathParts(name);
      const normalized = normalizeError(message);
      if (normalized) errors.set(name, normalized);
      else errors.delete(name);
    }
    status = "invalid";
    notify("error");
  }

  function clearErrors(name) {
    assertActive();
    if (name === undefined) {
      errors.clear();
      formError = null;
    } else {
      pathParts(name);
      errors.delete(name);
    }
    notify("clear-errors");
  }

  function runFieldValidator(name, field, signal) {
    const value = getValue(name);
    if (field.required && isEmpty(value)) {
      return Promise.resolve(field.requiredMessage ?? (field.label ?? name) + " is required");
    }
    if (!field.validate) return Promise.resolve(null);
    return Promise.resolve(field.validate(value, freezeValue(cloneValue(values)), {
      name, signal, form: api
    })).then(normalizeError);
  }

  async function validateField(name) {
    assertActive();
    const field = fields.get(name);
    if (!field) throw new Error("Field is not registered: " + name);

    field.controller?.abort();
    const controller = new AbortController();
    field.controller = controller;
    field.validationVersion += 1;
    const version = field.validationVersion;
    validating.add(name);
    notify("validate-field-start");

    try {
      const localPromise = runFieldValidator(name, field, controller.signal);
      const globalPromise = validateAll
        ? Promise.resolve(validateAll(freezeValue(cloneValue(values)), {
            signal: controller.signal, field: name, form: api
          })).then(result => flattenErrors(result).get(name) ?? null)
        : Promise.resolve(null);
      const [localError, globalError] = await Promise.all([localPromise, globalPromise]);
      if (controller.signal.aborted || field.validationVersion !== version || disposed) return false;

      const error = localError ?? globalError;
      if (error) errors.set(name, error);
      else errors.delete(name);
      validating.delete(name);
      field.controller = null;
      status = error ? "invalid" : "validated";
      notify("validate-field-complete");
      return !error;
    } catch (error) {
      if (controller.signal.aborted || disposed) return false;
      validating.delete(name);
      field.controller = null;
      report(error, { phase: "validate-field", field: name });
      errors.set(name, "Validation could not be completed.");
      status = "invalid";
      notify("validate-field-error");
      return false;
    }
  }

  async function validate() {
    assertActive();
    validationController?.abort();
    const controller = new AbortController();
    validationController = controller;
    const version = ++validationVersion;
    for (const field of fields.values()) {
      field.controller?.abort();
      field.controller = null;
      field.validationVersion += 1;
    }
    validating.clear();
    for (const name of fields.keys()) validating.add(name);
    notify("validate-start");

    try {
      const fieldPromises = [...fields].map(async ([name, field]) => [
        name, await runFieldValidator(name, field, controller.signal)
      ]);
      const globalPromise = validateAll
        ? Promise.resolve(validateAll(freezeValue(cloneValue(values)), {
            signal: controller.signal, form: api
          })).then(result => flattenErrors(result))
        : Promise.resolve(new Map());

      const [fieldResults, globalErrors] = await Promise.all([
        Promise.all(fieldPromises), globalPromise
      ]);

      if (controller.signal.aborted || validationVersion !== version || disposed) return false;

      errors.clear();
      for (const [name, message] of globalErrors) errors.set(name, message);
      for (const [name, message] of fieldResults) {
        if (message) errors.set(name, message);
        validating.delete(name);
      }
      formError = errors.get("__form") ?? null;
      errors.delete("__form");
      status = errors.size === 0 && formError === null ? "validated" : "invalid";
      notify("validate-complete");
      return errors.size === 0 && formError === null;
    } catch (error) {
      if (controller.signal.aborted || disposed) return false;
      validating.clear();
      report(error, { phase: "validate" });
      formError = "Validation could not be completed.";
      status = "invalid";
      notify("validate-error");
      return false;
    } finally {
      if (validationController === controller) validationController = null;
    }
  }

  function registerField(name, fieldOptions = {}) {
    assertActive();
    pathParts(name);
    assertRecord(fieldOptions, "Field options");
    if (fields.has(name)) throw new Error("Field is already registered: " + name);
    assertFunction(fieldOptions.validate, "Field validate", true);
    assertFunction(fieldOptions.normalize, "Field normalize", true);
    if (fieldOptions.label !== undefined && typeof fieldOptions.label !== "string") {
      throw new TypeError("Field label must be a string");
    }
    if (fieldOptions.requiredMessage !== undefined && typeof fieldOptions.requiredMessage !== "string") {
      throw new TypeError("Field requiredMessage must be a string");
    }
    if (fieldOptions.required !== undefined && typeof fieldOptions.required !== "boolean") {
      throw new TypeError("Field required must be a boolean");
    }

    const field = {
      name,
      label: fieldOptions.label,
      required: fieldOptions.required === true,
      requiredMessage: fieldOptions.requiredMessage,
      validate: fieldOptions.validate,
      normalize: fieldOptions.normalize,
      controller: null,
      validationVersion: 0
    };
    fields.set(name, field);
    notify("field-register");

    let active = true;
    const handle = {
      get name() { return name; },
      get value() { return getValue(name); },
      get error() { return errors.get(name) ?? null; },
      get touched() { return touched.has(name); },
      get dirty() {
        return !equalValue(getValue(name), getPath(initialValues, pathParts(name)));
      },
      get validating() { return validating.has(name); },
      get state() { return fieldSnapshot(name, values, initialValues, errors, touched, validating); },
      setValue: (value, setOptions) => setValue(name, value, setOptions),
      setError: message => setError(name, message),
      blur() {
        assertActive();
        touched.add(name);
        notify("field-blur");
        return validateField(name);
      },
      validate: () => validateField(name),
      subscribe(listener, subscribeOptions = {}) {
        assertFunction(listener, "Field subscriber");
        return api.subscribe(snapshot => listener(snapshot.fields[name] ?? null), subscribeOptions);
      },
      dispose() {
        if (!active) return;
        active = false;
        field.controller?.abort();
        fields.delete(name);
        validating.delete(name);
        touched.delete(name);
        errors.delete(name);
        notify("field-unregister");
      }
    };
    return Object.freeze(handle);
  }

  async function submit(handler = onSubmit) {
    assertActive();
    assertFunction(handler, "Form submit handler");
    if (isSubmitting) return false;

    submitCount += 1;
    for (const name of fields.keys()) touched.add(name);
    notify("submit-attempt");
    const valid = await validate();
    if (!valid || disposed) return false;

    submitController?.abort();
    const controller = new AbortController();
    submitController = controller;
    isSubmitting = true;
    status = "submitting";
    formError = null;
    notify("submit-start");

    try {
      await handler(freezeValue(cloneValue(values)), {
        signal: controller.signal,
        form: api
      });
      if (controller.signal.aborted || disposed) return false;
      status = "success";
      notify("submit-success");
      return true;
    } catch (error) {
      if (controller.signal.aborted || disposed) return false;
      if (error?.fieldErrors && typeof error.fieldErrors === "object") {
        for (const [name, message] of flattenErrors(error.fieldErrors)) {
          if (name === "__form") formError = message;
          else errors.set(name, message);
        }
      } else {
        formError = typeof error?.message === "string" && error.message
          ? error.message
          : "The form could not be submitted.";
      }
      report(error, { phase: "submit" });
      status = "error";
      notify("submit-error");
      return false;
    } finally {
      if (submitController === controller) {
        submitController = null;
        isSubmitting = false;
        notify("submit-finish");
      }
    }
  }

  function reset(nextValues = initialValues) {
    assertActive();
    validationController?.abort();
    validationController = null;
    validationVersion += 1;
    submitController?.abort();
    submitController = null;
    isSubmitting = false;
    for (const field of fields.values()) {
      field.controller?.abort();
      field.controller = null;
      field.validationVersion += 1;
    }
    values = cloneValue(nextValues);
    errors.clear();
    touched.clear();
    validating.clear();
    submitCount = 0;
    formError = null;
    status = "idle";
    notify("reset");
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    validationController?.abort();
    submitController?.abort();
    for (const field of fields.values()) field.controller?.abort();
    fields.clear();
    errors.clear();
    touched.clear();
    validating.clear();
    listeners.clear();
  }

  const api = Object.freeze({
    registerField,
    field(name) {
      const field = fields.get(name);
      if (!field) throw new Error("Field is not registered: " + name);
      return Object.freeze({
        get name() { return name; },
        get value() { return getValue(name); },
        get error() { return errors.get(name) ?? null; },
        get touched() { return touched.has(name); },
        get dirty() { return !equalValue(getValue(name), getPath(initialValues, pathParts(name))); },
        get validating() { return validating.has(name); },
        get state() { return fieldSnapshot(name, values, initialValues, errors, touched, validating); },
        setValue: (value, setOptions) => setValue(name, value, setOptions),
        setError: message => setError(name, message),
        blur() {
          assertActive();
          touched.add(name);
          notify("field-blur");
          return validateField(name);
        },
        validate: () => validateField(name)
      });
    },
    getValue,
    setValue,
    setError,
    clearErrors,
    validateField,
    validate,
    submit,
    reset,
    subscribe(listener, subscribeOptions = {}) {
      assertActive();
      assertFunction(listener, "Form subscriber");
      listeners.add(listener);
      if (subscribeOptions.immediate === true) {
        try { listener(makeSnapshot(), Object.freeze({ reason: "subscribe" })); }
        catch (error) { report(error, { phase: "subscriber", reason: "subscribe" }); }
      }
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(listener);
      };
    },
    getState: makeSnapshot,
    get isDisposed() { return disposed; },
    dispose
  });

  return api;
}
