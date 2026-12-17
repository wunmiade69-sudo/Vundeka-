function assertResult(value) {
  if (value === null || typeof value !== "object" ||
      (value.ok !== true && value.ok !== false) ||
      !Object.prototype.hasOwnProperty.call(value, value.ok ? "value" : "error")) {
    throw new TypeError("value must be a Vundeka Result");
  }
}

function assertCallback(callback, name) {
  if (typeof callback !== "function") throw new TypeError(`${name} must be a function`);
}

export function ok(value) {
  return Object.freeze({ ok: true, value });
}

export function err(error) {
  return Object.freeze({ ok: false, error });
}

export function isOk(value) {
  assertResult(value);
  return value.ok;
}

export function isErr(value) {
  return !isOk(value);
}

export function unwrap(value) {
  assertResult(value);
  if (!value.ok) {
    const error = value.error instanceof Error
      ? value.error
      : new Error(String(value.error));
    throw error;
  }
  return value.value;
}

export function unwrapOr(value, fallback) {
  assertResult(value);
  return value.ok ? value.value : fallback;
}

export function map(value, mapper) {
  assertResult(value);
  assertCallback(mapper, "mapper");
  return value.ok ? ok(mapper(value.value)) : value;
}

export function mapError(value, mapper) {
  assertResult(value);
  assertCallback(mapper, "mapper");
  return value.ok ? value : err(mapper(value.error));
}

export function andThen(value, mapper) {
  assertResult(value);
  assertCallback(mapper, "mapper");
  if (!value.ok) return value;
  const next = mapper(value.value);
  assertResult(next);
  return next;
}

export function all(values) {
  if (!Array.isArray(values)) throw new TypeError("values must be an array");
  const collected = [];
  for (const value of values) {
    assertResult(value);
    if (!value.ok) return value;
    collected.push(value.value);
  }
  return ok(collected);
}
