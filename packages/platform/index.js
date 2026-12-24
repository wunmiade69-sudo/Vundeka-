const TARGETS = new Set(['web', 'android', 'ios', 'windows', 'macos', 'linux']);
const CAPABILITY = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/;
const METHOD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const DEFAULT_MAX_PAYLOAD_BYTES = 262144;

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    return Reflect.ownKeys(value).every(key => {
      if (typeof key !== 'string') return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return Boolean(descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value'));
    });
  } catch { return false; }
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) return false;
    }
    return Reflect.ownKeys(value).every(key =>
      key === 'length' || (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)
    );
  } catch { return false; }
}

function cloneJson(value, seen = new Set(), depth = 0) {
  if (depth > 32) throw new RangeError('Platform payload exceeds maximum nesting depth.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (!isDenseArray(value)) throw new TypeError('Platform payload arrays must be dense data arrays.');
    if (seen.has(value)) throw new TypeError('Platform payload cannot contain cycles.');
    seen.add(value);
    const result = value.map(item => cloneJson(item, seen, depth + 1));
    seen.delete(value);
    return result;
  }
  if (!isPlainRecord(value)) throw new TypeError('Platform payload objects must contain only own data properties.');
  if (seen.has(value)) throw new TypeError('Platform payload cannot contain cycles.');
  seen.add(value);
  const result = Object.create(null);
  for (const key of Object.keys(value)) {
    if (BLOCKED_KEYS.has(key)) throw new TypeError('Platform payload contains an unsafe property name.');
    result[key] = cloneJson(Object.getOwnPropertyDescriptor(value, key).value, seen, depth + 1);
  }
  seen.delete(value);
  return result;
}

function boundedClone(value, maxBytes) {
  const result = cloneJson(value);
  const bytes = new TextEncoder().encode(JSON.stringify(result)).length;
  if (bytes > maxBytes) throw new RangeError('Platform payload exceeds the configured byte limit.');
  return result;
}

/**
 * Create a capability-scoped bridge for a web, mobile or desktop host.
 * The host must inject native implementations; this package never assumes
 * that a target capability exists merely because a target name was selected.
 */
export function createPlatformHost({
  target,
  capabilities = [],
  adapters = {},
  maxPayloadBytes = DEFAULT_MAX_PAYLOAD_BYTES
} = {}) {
  if (!TARGETS.has(target)) throw new TypeError('Unsupported Vundeka platform target.');
  if (!isDenseArray(capabilities) || !capabilities.every(value =>
    typeof value === 'string' && value.length <= 128 && CAPABILITY.test(value)
  )) throw new TypeError('Platform capabilities must be exact scoped identifiers.');
  if (new Set(capabilities).size !== capabilities.length) throw new TypeError('Platform capabilities must be unique.');
  if (!isPlainRecord(adapters)) throw new TypeError('Platform adapters must be a plain data record.');
  if (!Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1 || maxPayloadBytes > 4194304) {
    throw new RangeError('maxPayloadBytes must be between 1 and 4194304.');
  }

  const granted = new Set(capabilities);
  const handlers = new Map();
  for (const capability of Object.keys(adapters)) {
    if (!CAPABILITY.test(capability) || !granted.has(capability)) {
      throw new Error('An adapter cannot be registered without an explicit capability grant.');
    }
    const handler = Object.getOwnPropertyDescriptor(adapters, capability).value;
    if (typeof handler !== 'function') throw new TypeError('Each platform adapter must be a function.');
    handlers.set(capability, handler);
  }

  return Object.freeze({
    target,
    capabilities: Object.freeze([...capabilities].sort()),
    hasCapability(capability) {
      return typeof capability === 'string' && granted.has(capability) && handlers.has(capability);
    },
    async invoke(capability, payload = null, options = {}) {
      if (typeof capability !== 'string' || !granted.has(capability)) {
        throw new Error('Platform capability is not granted.');
      }
      const handler = handlers.get(capability);
      if (!handler) throw new Error('No trusted host adapter is registered for this capability.');
      if (options !== undefined && (!isPlainRecord(options) ||
          (options.signal !== undefined && (!options.signal || typeof options.signal.aborted !== 'boolean' ||
            typeof options.signal.addEventListener !== 'function')))) {
        throw new TypeError('Platform invocation options are invalid.');
      }
      const signal = options.signal;
      if (signal?.aborted) throw signal.reason || new Error('Platform invocation aborted.');
      const safePayload = boundedClone(payload, maxPayloadBytes);
      const result = await handler(safePayload, Object.freeze({ target, capability, signal }));
      if (signal?.aborted) throw signal.reason || new Error('Platform invocation aborted.');
      return boundedClone(result, maxPayloadBytes);
    }
  });
}

export const PLATFORM_TARGETS = Object.freeze([...TARGETS]);
export const DEFAULT_PLATFORM_PAYLOAD_BYTES = DEFAULT_MAX_PAYLOAD_BYTES;
