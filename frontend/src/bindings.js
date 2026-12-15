const bindingTypes = new Set(["string", "number", "integer", "boolean", "object", "array"]);

function assertRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function assertFunction(value, label) {
  if (typeof value !== "function") throw new TypeError(label + " must be a function");
}

function describeValue(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Declares a validated component prop backed by a selected application-store value.
 * update(state, value, context) must return the next complete store state.
 */
export function createTypedBinding(options = {}) {
  assertRecord(options, "Typed binding options");
  const { store, select, type, nullable = false, parse, validate, equals, update, changeProp } = options;

  if (typeof store !== "string" || !store.trim()) {
    throw new TypeError("A typed binding requires a non-empty store name");
  }
  assertFunction(select, "Typed binding selector");
  if (!bindingTypes.has(type)) {
    throw new TypeError("Unsupported binding type '" + String(type) + "'; expected " + [...bindingTypes].join(", "));
  }
  if (typeof nullable !== "boolean") throw new TypeError("Binding nullable must be a boolean");
  if (parse !== undefined) assertFunction(parse, "Binding parser");
  if (validate !== undefined) assertFunction(validate, "Binding validator");
  if (equals !== undefined) assertFunction(equals, "Binding equality check");
  if (update !== undefined) assertFunction(update, "Binding state updater");
  if (changeProp !== undefined && (typeof changeProp !== "string" || !changeProp.trim())) {
    throw new TypeError("Binding changeProp must be a non-empty string");
  }
  if (changeProp !== undefined && update === undefined) {
    throw new TypeError("Binding changeProp requires an update(state, value) function");
  }

  return Object.freeze({ store, select, type, nullable, parse, validate, equals, update, changeProp });
}

export function validateTypedBindingValue(value, binding, context = {}) {
  if (value === null && binding.nullable) return value;
  if (value === undefined) {
    throw new TypeError("Binding '" + context.prop + "' does not accept undefined");
  }

  let valid = false;
  switch (binding.type) {
    case "string": valid = typeof value === "string"; break;
    case "number": valid = typeof value === "number" && Number.isFinite(value); break;
    case "integer": valid = Number.isSafeInteger(value); break;
    case "boolean": valid = typeof value === "boolean"; break;
    case "object": valid = typeof value === "object" && value !== null && !Array.isArray(value); break;
    case "array": valid = Array.isArray(value); break;
    default: throw new TypeError("Unsupported binding type '" + String(binding.type) + "'");
  }

  if (!valid) {
    const expected = binding.type + (binding.nullable ? " or null" : "");
    throw new TypeError("Binding '" + context.prop + "' expected " + expected + ", received " + describeValue(value));
  }

  if (binding.validate) {
    const result = binding.validate(value, context);
    if (result === false) throw new TypeError("Binding '" + context.prop + "' failed validation");
    if (typeof result === "string" && result.trim()) throw new TypeError(result);
    if (result !== undefined && result !== true && result !== null && result !== "") {
      throw new TypeError("Binding validator for '" + context.prop + "' must return true, false, a message, or undefined");
    }
  }
  return value;
}

export function parseTypedBindingInput(input, binding, context = {}) {
  let raw = input;
  const target = input && typeof input === "object"
    ? (input.currentTarget ?? input.target)
    : null;

  if (target && typeof target === "object") {
    if (binding.type === "boolean" && typeof target.checked === "boolean") {
      raw = target.checked;
    } else if ("value" in target) {
      raw = target.value;
    }
  }

  let value = raw;
  if (binding.parse) {
    value = binding.parse(raw, context);
  } else if ((binding.type === "number" || binding.type === "integer") && typeof raw === "string") {
    if (!raw.trim()) throw new TypeError("Binding '" + context.prop + "' requires a numeric value");
    value = Number(raw);
  }
  return validateTypedBindingValue(value, binding, context);
}
