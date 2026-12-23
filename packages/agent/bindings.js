const BINDING_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;

const isValidBinding = value =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.trim() === value &&
  BINDING_PATTERN.test(value) &&
  !/^(sk-|AIza|gh[pousr]_|xox[baprs]-)/i.test(value);

/**
 * Build an immutable lookup facade for trusted host tool handlers.
 *
 * Entries are supplied by server-side application code. The returned facade
 * exposes resolution only; it never serializes or exposes handlers to a model.
 */
export function createToolBindingRegistry(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError('Tool bindings must be provided as an array');
  }

  const handlers = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !isValidBinding(entry.binding)) {
      throw new TypeError('Each tool binding requires a valid logical binding identifier');
    }
    if (typeof entry.handler !== 'function') {
      throw new TypeError(`Tool binding "${entry.binding}" requires a function handler`);
    }
    if (handlers.has(entry.binding)) {
      throw new TypeError(`Duplicate tool binding "${entry.binding}"`);
    }
    handlers.set(entry.binding, entry.handler);
  }

  return Object.freeze({
    has(binding) {
      return isValidBinding(binding) && handlers.has(binding);
    },
    resolve(binding) {
      if (!isValidBinding(binding)) return null;
      return handlers.get(binding) || null;
    },
    list() {
      return Object.freeze([...handlers.keys()]);
    }
  });
}

/**
 * Resolve a declared tool's host binding without invoking it.
 * Unknown, malformed or unregistered bindings fail closed.
 */
export function resolveToolBinding(tool, registry) {
  if (!tool || typeof tool !== 'object' ||
      !isValidBinding(tool.host) ||
      !registry || typeof registry.resolve !== 'function') return null;
  return registry.resolve(tool.host);
}
