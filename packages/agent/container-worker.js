import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';

const EVENT_PREFIX = '__VUNDEKA_AGENT_EVENT__:';
const TOOL_ROOT = '/opt/vundeka/tools';
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;
const CAPABILITY_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/;
const MAX_REQUEST_BYTES = 1048576;

function writeEvent(payload) {
  const line = '\n' + EVENT_PREFIX + JSON.stringify(payload) + '\n';
  process.stdout.write(line);
}

function finish(payload) {
  const line = '\n' + EVENT_PREFIX + JSON.stringify({ type: 'result', ...payload }) + '\n';
  process.stdout.end(line, () => process.exit(payload.ok ? 0 : 1));
}

function parseLine(line, maxBytes) {
  if (Buffer.byteLength(line, 'utf8') > maxBytes) throw new RangeError('request_limit_exceeded');
  return JSON.parse(line);
}

async function main() {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const pending = new Map();
  let requestStarted = false;
  let completed = false;
  let callCount = 0;
  let maxBrokerCalls = 0;
  let maxBrokerInputBytes = 0;
  let maxOutputBytes = 0;
  let allowedCapabilities = new Set();

  const rejectPending = reason => {
    for (const entry of pending.values()) entry.reject(new Error(reason));
    pending.clear();
  };

  async function execute(request) {
    try {
      if (!request || typeof request !== 'object' || Array.isArray(request) ||
          request.type !== 'invoke' || typeof request.modulePath !== 'string' ||
          typeof request.exportName !== 'string' || !EXPORT_PATTERN.test(request.exportName) ||
          !Number.isSafeInteger(request.maxOutputBytes) ||
          request.maxOutputBytes < 1 || request.maxOutputBytes > MAX_REQUEST_BYTES ||
          !Array.isArray(request.allowedCapabilities) ||
          request.allowedCapabilities.length > 32 ||
          !request.allowedCapabilities.every(name => typeof name === 'string' && CAPABILITY_PATTERN.test(name)) ||
          new Set(request.allowedCapabilities).size !== request.allowedCapabilities.length ||
          !Number.isSafeInteger(request.maxBrokerCalls) || request.maxBrokerCalls < 0 || request.maxBrokerCalls > 32 ||
          !Number.isSafeInteger(request.maxBrokerInputBytes) || request.maxBrokerInputBytes < 1 ||
          request.maxBrokerInputBytes > MAX_REQUEST_BYTES) {
        throw new TypeError('invalid_request');
      }
      maxBrokerCalls = request.maxBrokerCalls;
      maxBrokerInputBytes = request.maxBrokerInputBytes;
      maxOutputBytes = request.maxOutputBytes;
      allowedCapabilities = new Set(request.allowedCapabilities);

      const requestedPath = path.posix.normalize(request.modulePath);
      if (!requestedPath.startsWith(TOOL_ROOT + '/') || requestedPath !== request.modulePath) {
        throw new TypeError('module_outside_image_tool_directory');
      }
      const root = realpathSync(TOOL_ROOT);
      const modulePath = realpathSync(requestedPath);
      if (!modulePath.startsWith(root + path.sep)) throw new TypeError('module_outside_image_tool_directory');

      const module = await import(pathToFileURL(modulePath).href);
      const handler = module[request.exportName];
      if (typeof handler !== 'function') throw new TypeError('handler_export_missing');

      const callHostCapability = (name, input) => {
        if (typeof name !== 'string' || !CAPABILITY_PATTERN.test(name) || !allowedCapabilities.has(name)) {
          return Promise.reject(new Error('capability_not_allowed'));
        }
        if (callCount >= maxBrokerCalls) return Promise.reject(new Error('capability_call_limit_exceeded'));
        let json;
        try {
          json = JSON.stringify(input);
          if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > maxBrokerInputBytes) {
            throw new RangeError('capability_input_limit_exceeded');
          }
          input = JSON.parse(json);
        } catch {
          return Promise.reject(new Error('capability_input_invalid'));
        }
        const requestId = 'b' + (++callCount);
        let resolveCall;
        let rejectCall;
        const promise = new Promise((resolve, reject) => {
          resolveCall = resolve;
          rejectCall = reject;
        });
        pending.set(requestId, { resolve: resolveCall, reject: rejectCall, promise });
        // Attach a rejection observer even when a tool forgets to await the call.
        void promise.catch(() => {});
        try {
          writeEvent({ type: 'broker_call', requestId, capability: name, input });
        } catch {
          pending.delete(requestId);
          rejectCall(new Error('capability_transport_failed'));
        }
        return promise;
      };

      const safeContext = Object.freeze({
        ...(request.context || {}),
        callHostCapability
      });
      const result = await handler(request.input, safeContext);
      // Do not let un-awaited host requests outlive the tool invocation.
      if (pending.size > 0) {
        await Promise.all([...pending.values()].map(entry => entry.promise));
      }
      const json = JSON.stringify(result);
      if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > maxOutputBytes) {
        throw new RangeError('output_limit_exceeded');
      }
      completed = true;
      finish({ ok: true, result: JSON.parse(json) });
    } catch {
      completed = true;
      rejectPending('capability_transport_closed');
      finish({ ok: false, reason: 'container_tool_failed' });
    }
  }

  for await (const line of lines) {
    if (completed) break;
    let message;
    try {
      message = parseLine(line, MAX_REQUEST_BYTES);
    } catch {
      completed = true;
      rejectPending('capability_transport_closed');
      finish({ ok: false, reason: 'invalid_protocol_message' });
      break;
    }

    if (!requestStarted) {
      requestStarted = true;
      void execute(message);
      continue;
    }

    if (!message || message.type !== 'broker_result' ||
        typeof message.requestId !== 'string' ||
        typeof message.ok !== 'boolean') {
      continue;
    }
    const entry = pending.get(message.requestId);
    if (!entry) continue;
    pending.delete(message.requestId);
    if (message.ok === true && Object.hasOwn(message, 'result')) {
      try {
        const json = JSON.stringify(message.result);
        if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > maxBrokerInputBytes) {
          entry.reject(new Error('capability_result_invalid'));
        } else {
          entry.resolve(JSON.parse(json));
        }
      } catch {
        entry.reject(new Error('capability_result_invalid'));
      }
    } else {
      entry.reject(new Error('capability_denied'));
    }
  }

  if (!completed) {
    rejectPending('capability_transport_closed');
    if (!requestStarted) finish({ ok: false, reason: 'missing_invoke_request' });
  }
}

main().catch(() => {
  const line = '\n' + EVENT_PREFIX + JSON.stringify({ type: 'result', ok: false, reason: 'container_worker_failed' }) + '\n';
  process.stdout.end(line, () => process.exit(1));
});
