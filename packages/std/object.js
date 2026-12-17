function assertObject(value, name = "value") {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be a non-null, non-array object`);
  }
}

function safeAssign(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  });
}

export function hasOwn(value, key) {
  assertObject(value);
  if (typeof key !== "string" && typeof key !== "symbol") {
    throw new TypeError("key must be a string or symbol");
  }
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function pick(value, keys) {
  assertObject(value);
  if (!Array.isArray(keys)) throw new TypeError("keys must be an array");
  const result = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" && typeof key !== "symbol") {
      throw new TypeError("each key must be a string or symbol");
    }
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      safeAssign(result, key, value[key]);
    }
  }
  return result;
}

export function omit(value, keys) {
  assertObject(value);
  if (!Array.isArray(keys)) throw new TypeError("keys must be an array");
  const omitted = new Set(keys);
  for (const key of omitted) {
    if (typeof key !== "string" && typeof key !== "symbol") {
      throw new TypeError("each key must be a string or symbol");
    }
  }
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor?.enumerable && !omitted.has(key)) {
      safeAssign(result, key, value[key]);
    }
  }
  return result;
}

export function mapValues(value, mapper) {
  assertObject(value);
  if (typeof mapper !== "function") throw new TypeError("mapper must be a function");
  const result = Object.create(null);
  for (const key of Object.keys(value)) {
    safeAssign(result, key, mapper(value[key], key, value));
  }
  return result;
}

export function entries(value) {
  assertObject(value);
  return Object.entries(value);
}
