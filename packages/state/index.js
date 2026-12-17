/**
 * Vundeka State: small, dependency-free observable state primitives.
 * State snapshots are immutable; updates publish one new snapshot.
 */

const forbiddenPathParts = new Set(['__proto__', 'prototype', 'constructor']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneValue(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) {
    const copy = [];
    seen.set(value, copy);
    value.forEach((item, index) => { copy[index] = cloneValue(item, seen); });
    return copy;
  }
  if (isPlainObject(value)) {
    const copy = Object.create(Object.getPrototypeOf(value));
    seen.set(value, copy);
    for (const [key, item] of Object.entries(value)) {
      Object.defineProperty(copy, key, { value: cloneValue(item, seen), enumerable: true, configurable: true, writable: true });
    }
    return copy;
  }
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch { /* keep non-cloneable instances by reference */ }
  }
  return value;
}

function freezeSnapshot(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value) || isPlainObject(value)) {
    for (const item of Object.values(value)) freezeSnapshot(item, seen);
    Object.freeze(value);
  }
  return value;
}

function assertStateObject(value, label = 'State') {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be a plain object`);
  return value;
}

function shallowEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (!isPlainObject(left) || !isPlainObject(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key => Object.hasOwn(right, key) && Object.is(left[key], right[key]));
}

function resolvePath(path) {
  const parts = Array.isArray(path) ? path : typeof path === 'string' ? path.split('.') : null;
  if (!parts || parts.length === 0 || parts.some(part => typeof part !== 'string' || !part.length || forbiddenPathParts.has(part))) {
    throw new TypeError('State path must contain safe, non-empty property names');
  }
  return parts;
}

function setNestedValue(source, path, value) {
  const [head, ...tail] = path;
  const base = Array.isArray(source) ? source.slice() : isPlainObject(source) ? { ...source } : {};
  if (tail.length === 0) base[head] = value;
  else base[head] = setNestedValue(source?.[head], tail, value);
  return base;
}

export function createStore(initialState = {}) {
  assertStateObject(initialState, 'Initial state');
  const initialSnapshot = freezeSnapshot(cloneValue(initialState));
  let state = initialSnapshot;
  let version = 0;
  let batchDepth = 0;
  let pendingPrevious;
  let destroyed = false;
  const listeners = new Set();

  function assertActive() {
    if (destroyed) throw new Error('This Vundeka store has been destroyed');
  }

  function notify(previous) {
    if (destroyed) return;
    for (const listener of [...listeners]) {
      try { listener(state, previous, version); }
      catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }

  function publish(nextState) {
    assertActive();
    assertStateObject(nextState);
    const next = freezeSnapshot(cloneValue(nextState));
    if (shallowEqual(state, next)) return state;
    const previous = state;
    state = next;
    version += 1;
    if (batchDepth > 0) pendingPrevious ??= previous;
    else notify(previous);
    return state;
  }

  const store = {
    getState() { assertActive(); return state; },
    getVersion() { assertActive(); return version; },
    select(selector) {
      assertActive();
      if (typeof selector !== 'function') throw new TypeError('selector must be a function');
      return selector(state);
    },
    setState(update, options = {}) {
      assertActive();
      if (typeof options !== 'object' || options === null) throw new TypeError('setState options must be an object');
      const patch = typeof update === 'function' ? update(state) : update;
      if (patch == null) return state;
      assertStateObject(patch, 'State update');
      return publish(options.replace === true ? patch : { ...state, ...patch });
    },
    update(path, valueOrUpdater) {
      assertActive();
      const parts = resolvePath(path);
      let current = state;
      for (const part of parts) current = current?.[part];
      const value = typeof valueOrUpdater === 'function' ? valueOrUpdater(current) : valueOrUpdater;
      const next = setNestedValue(state, parts, cloneValue(value));
      return publish(next);
    },
    reset(nextInitialState = initialSnapshot) {
      assertActive();
      assertStateObject(nextInitialState, 'Reset state');
      return publish(nextInitialState);
    },
    subscribe(listener, options = {}) {
      assertActive();
      if (typeof listener !== 'function') throw new TypeError('listener must be a function');
      listeners.add(listener);
      if (options.immediate === true) listener(state, state, version);
      return () => listeners.delete(listener);
    },
    subscribeSelector(selector, listener, options = {}) {
      assertActive();
      if (typeof selector !== 'function' || typeof listener !== 'function') {
        throw new TypeError('subscribeSelector requires selector and listener functions');
      }
      const equalityFn = options.equalityFn || Object.is;
      if (typeof equalityFn !== 'function') throw new TypeError('equalityFn must be a function');
      let selected = selector(state);
      if (options.immediate === true) listener(selected, selected, state, version);
      return store.subscribe((nextState, previousState, nextVersion) => {
        const nextSelected = selector(nextState);
        if (equalityFn(selected, nextSelected)) return;
        const previousSelected = selected;
        selected = nextSelected;
        listener(nextSelected, previousSelected, nextState, nextVersion, previousState);
      });
    },
    batch(callback) {
      assertActive();
      if (typeof callback !== 'function') throw new TypeError('batch requires a callback');
      batchDepth += 1;
      try { return callback(store); }
      finally {
        batchDepth -= 1;
        if (batchDepth === 0 && pendingPrevious) {
          const previous = pendingPrevious;
          pendingPrevious = undefined;
          notify(previous);
        }
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listeners.clear();
      pendingPrevious = undefined;
    }
  };

  return store;
}

/** Create a read-only store that publishes only when its selected value changes. */
export function derivedStore(source, selector, options = {}) {
  if (!source || typeof source.getState !== 'function' || typeof source.subscribe !== 'function') {
    throw new TypeError('derivedStore requires a Vundeka-compatible source store');
  }
  if (typeof selector !== 'function') throw new TypeError('derivedStore selector must be a function');
  const equalityFn = options.equalityFn || Object.is;
  if (typeof equalityFn !== 'function') throw new TypeError('equalityFn must be a function');
  let value = selector(source.getState());
  const listeners = new Set();
  const unsubscribeSource = source.subscribe((state, previousState, version) => {
    const next = selector(state);
    if (equalityFn(value, next)) return;
    const previous = value;
    value = next;
    for (const listener of [...listeners]) listener(value, previous, version, state, previousState);
  });
  let destroyed = false;
  return {
    getState() { if (destroyed) throw new Error('This derived store has been destroyed'); return value; },
    subscribe(listener, subscribeOptions = {}) {
      if (destroyed) throw new Error('This derived store has been destroyed');
      if (typeof listener !== 'function') throw new TypeError('listener must be a function');
      listeners.add(listener);
      if (subscribeOptions.immediate === true) listener(value, value, 0);
      return () => listeners.delete(listener);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribeSource();
      listeners.clear();
    }
  };
}
