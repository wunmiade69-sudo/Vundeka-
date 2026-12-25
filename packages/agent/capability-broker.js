import { isPlainDataArray, isPlainDataRecord } from './policy.js';
import { AGENT_APPROVAL_CONTEXT } from './authority-context.js';
import { AGENT_AUTHORITY_CONTEXT } from './authority-context.js';

const CAPABILITY_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/;
const MAX_DEPTH = 32;
const MAX_ARRAY_ITEMS = 10000;
const MAX_RECORD_PROPERTIES = 256;

function cloneJson(value, seen = new Set(), depth = 0) {
  if (depth > MAX_DEPTH) throw new RangeError('JSON data is nested too deeply.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (!isPlainDataArray(value) || value.length > MAX_ARRAY_ITEMS || seen.has(value)) {
      throw new TypeError('Only dense, acyclic JSON arrays are accepted.');
    }
    seen.add(value);
    const copy = value.map(item => cloneJson(item, seen, depth + 1));
    seen.delete(value);
    return Object.freeze(copy);
  }
  if (!isPlainDataRecord(value) || seen.has(value) ||
      Object.keys(value).length > MAX_RECORD_PROPERTIES) {
    throw new TypeError('Only plain, acyclic JSON records are accepted.');
  }
  seen.add(value);
  const copy = {};
  for (const key of Object.keys(value)) {
    Object.defineProperty(copy, key, {
      value: cloneJson(Object.getOwnPropertyDescriptor(value, key).value, seen, depth + 1),
      enumerable: true,
      configurable: false,
      writable: false
    });
  }
  seen.delete(value);
  return Object.freeze(copy);
}

function boundedJson(value, maxBytes, label) {
  const copy = cloneJson(value);
  const json = JSON.stringify(copy);
  if (Buffer.byteLength(json, 'utf8') > maxBytes) {
    throw new RangeError(label + ' exceeds its configured byte limit.');
  }
  return { copy, json };
}

function validLimit(value, fallback, maximum) {
  const limit = value ?? fallback;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
    throw new RangeError('Capability broker limits are outside the supported range.');
  }
  return limit;
}

/**
 * Build a host-only broker for the small set of operations an offline agent
 * container may request. Each dispatch re-runs the entry's authorization
 * callback; no authorization result is cached between calls.
 *
 * Broker handlers remain trusted host application code. The container receives
 * only JSON request/reply data and never receives the handler or credentials.
 */
export function createHostCapabilityBroker(entries, options = {}) {
  if (!isPlainDataArray(entries) || !isPlainDataRecord(options)) {
    throw new TypeError('Capability broker entries and options must be plain data.');
  }
  const maxConcurrentCalls = validLimit(options.maxConcurrentCalls, 8, 64);
  const handlers = new Map();

  for (const entry of entries) {
    if (!isPlainDataRecord(entry) ||
        typeof entry.name !== 'string' ||
        !CAPABILITY_PATTERN.test(entry.name) ||
        typeof entry.authorize !== 'function' ||
        typeof entry.handler !== 'function') {
      throw new TypeError('Each broker entry requires a valid name, authorize callback and handler.');
    }
    if (handlers.has(entry.name)) throw new TypeError('Duplicate host capability: ' + entry.name);
    handlers.set(entry.name, Object.freeze({
      authorize: entry.authorize,
      handler: entry.handler,
      maxInputBytes: validLimit(entry.maxInputBytes, 16384, 1048576),
      maxOutputBytes: validLimit(entry.maxOutputBytes, 16384, 1048576)
    }));
  }

  let activeCalls = 0;
  return Object.freeze({
    has(name) {
      return typeof name === 'string' && handlers.has(name);
    },
    list() {
      return Object.freeze([...handlers.keys()].sort());
    },
    async dispatch(name, input, context = {}) {
      if (typeof name !== 'string' || !handlers.has(name)) {
        throw new Error('capability_not_registered');
      }
      const entry = handlers.get(name);
      if (activeCalls >= maxConcurrentCalls) throw new Error('capability_broker_busy');

      let safeInput;
      let safeMetadata;
      try {
        safeInput = boundedJson(input, entry.maxInputBytes, 'Capability input').copy;
        const metadata = {};
        for (const key of ['agentId', 'agentName', 'toolName', 'principal', 'resource']) {
          if (context[key] !== undefined) metadata[key] = context[key];
        }
        safeMetadata = boundedJson(metadata, 65536, 'Capability context').copy;
      } catch {
        throw new Error('capability_request_invalid');
      }

      const signal = context.signal;
      if (signal?.aborted) throw new Error('capability_cancelled');
      activeCalls += 1;
      try {
        const authorizationContext = Object.freeze({
          ...safeMetadata,
          capability: name,
          input: safeInput,
          signal,
          ...(context[AGENT_AUTHORITY_CONTEXT] === AGENT_AUTHORITY_CONTEXT
            ? { [AGENT_AUTHORITY_CONTEXT]: AGENT_AUTHORITY_CONTEXT }
            : {}),
          ...(context[AGENT_APPROVAL_CONTEXT]
            ? { [AGENT_APPROVAL_CONTEXT]: context[AGENT_APPROVAL_CONTEXT] }
            : {})
        });
        let allowed = false;
        try {
          // Authorization is intentionally invoked for every request.
          allowed = (await entry.authorize(authorizationContext)) === true;
        } catch {
          allowed = false;
        }
        if (!allowed) throw new Error('capability_denied');
        if (signal?.aborted) throw new Error('capability_cancelled');

        let result;
        try {
          result = await entry.handler(safeInput, authorizationContext);
        } catch {
          throw new Error('capability_execution_failed');
        }
        if (signal?.aborted) throw new Error('capability_cancelled');
        try {
          return boundedJson(result, entry.maxOutputBytes, 'Capability output').copy;
        } catch {
          throw new Error('capability_output_invalid');
        }
      } finally {
        activeCalls -= 1;
      }
    }
  });
}
