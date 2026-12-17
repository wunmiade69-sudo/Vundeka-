const MAX_RANGE_LENGTH = 100_000;

function assertArray(value, name = "value") {
  if (!Array.isArray(value)) throw new TypeError(`${name} must be an array`);
}

function assertCallback(callback, name = "callback") {
  if (typeof callback !== "function") throw new TypeError(`${name} must be a function`);
}

export function first(values) {
  assertArray(values);
  return values.length === 0 ? undefined : values[0];
}

export function last(values) {
  assertArray(values);
  return values.length === 0 ? undefined : values[values.length - 1];
}

export function unique(values) {
  assertArray(values);
  return [...new Set(values)];
}

export function compact(values) {
  assertArray(values);
  return values.filter(Boolean);
}

export function chunk(values, size) {
  assertArray(values);
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new RangeError("size must be a positive safe integer");
  }

  const output = [];
  for (let index = 0; index < values.length; index += size) {
    output.push(values.slice(index, index + size));
  }
  return output;
}

export function range(start, end, step = 1) {
  if (![start, end, step].every(Number.isFinite)) {
    throw new TypeError("start, end and step must be finite numbers");
  }
  if (step === 0) throw new RangeError("step must not be zero");
  if (start < end && step < 0 || start > end && step > 0) {
    throw new RangeError("step direction must move from start toward end");
  }

  const length = Math.max(0, Math.ceil((end - start) / step));
  if (length > MAX_RANGE_LENGTH) {
    throw new RangeError(`range is limited to ${MAX_RANGE_LENGTH} items`);
  }
  return Array.from({ length }, (_, index) => start + index * step);
}

export function sum(values, selector) {
  assertArray(values);
  if (selector !== undefined) assertCallback(selector, "selector");
  return values.reduce((total, value, index) => {
    const item = selector ? selector(value, index, values) : value;
    if (typeof item !== "number" || !Number.isFinite(item)) {
      throw new TypeError(`array item at index ${index} must resolve to a finite number`);
    }
    return total + item;
  }, 0);
}

export function average(values, selector) {
  assertArray(values);
  if (values.length === 0) return null;
  return sum(values, selector) / values.length;
}

export function groupBy(values, selector) {
  assertArray(values);
  assertCallback(selector, "selector");
  const groups = new Map();
  values.forEach((value, index) => {
    const key = selector(value, index, values);
    const group = groups.get(key);
    if (group) group.push(value);
    else groups.set(key, [value]);
  });
  return groups;
}

export function partition(values, predicate) {
  assertArray(values);
  assertCallback(predicate, "predicate");
  const matched = [];
  const unmatched = [];
  values.forEach((value, index) => {
    (predicate(value, index, values) ? matched : unmatched).push(value);
  });
  return { matched, unmatched };
}

export function flatten(values, depth = 1) {
  assertArray(values);
  if (depth !== Infinity && (!Number.isSafeInteger(depth) || depth < 0)) {
    throw new RangeError("depth must be a non-negative safe integer or Infinity");
  }
  return values.flat(depth);
}

export function sumBy(values, selector) {
  return sum(values, selector);
}
