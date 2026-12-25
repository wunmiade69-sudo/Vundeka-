import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { AGENT_AUTHORITY_CONTEXT, AGENT_APPROVAL_CONTEXT } from './authority-context.js';

const DIGEST_IMAGE = /^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/;
const LOCAL_IMAGE_ID = /^[a-f0-9]{64}$/;
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;
const CAPABILITY_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/;
const MODULE_PATH_PATTERN = /^\/opt\/vundeka\/tools\/[A-Za-z0-9_./@+-]+$/;
const EVENT_PREFIX = '__VUNDEKA_AGENT_EVENT__:';

function serialize(value, maxBytes, label) {
  let json;
  try { json = JSON.stringify(value); } catch {
    throw new TypeError(label + ' must be JSON serializable.');
  }
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > maxBytes) {
    throw new RangeError(label + ' exceeds the configured byte limit.');
  }
  return json;
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Container tool options must be an object.');
  }
  const image = options.image;
  if (typeof image !== 'string' || (!DIGEST_IMAGE.test(image) && !LOCAL_IMAGE_ID.test(image))) {
    throw new TypeError('Container image must be pinned by sha256 digest or a full local image ID.');
  }
  const modulePath = options.modulePath;
  const exportName = options.exportName ?? 'default';
  if (typeof modulePath !== 'string' || !MODULE_PATH_PATTERN.test(modulePath) ||
      modulePath.split('/').some(part => part === '.' || part === '..')) {
    throw new TypeError('Tool module must be an absolute path inside /opt/vundeka/tools.');
  }
  if (typeof exportName !== 'string' || !EXPORT_PATTERN.test(exportName)) {
    throw new TypeError('A valid module export name is required.');
  }
  const timeoutMs = options.timeoutMs ?? 10000;
  const memoryMb = options.memoryMb ?? 128;
  const maxHeapMb = options.maxHeapMb ?? 48;
  const cpuCount = options.cpuCount ?? 0.5;
  const pidsLimit = options.pidsLimit ?? 16;
  const tmpfsMb = options.tmpfsMb ?? 16;
  const maxInputBytes = options.maxInputBytes ?? 65536;
  const maxOutputBytes = options.maxOutputBytes ?? 65536;
  const capabilityBroker = options.capabilityBroker;
  const maxBrokerCalls = options.maxBrokerCalls ?? (capabilityBroker?.singleUse === true ? 1 : 16);
  const maxBrokerInputBytes = options.maxBrokerInputBytes ?? Math.min(16384, maxInputBytes);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000 ||
      !Number.isSafeInteger(memoryMb) || memoryMb < 64 || memoryMb > 2048 ||
      !Number.isSafeInteger(maxHeapMb) || maxHeapMb < 16 || maxHeapMb > 512 ||
      maxHeapMb + 32 > memoryMb ||
      typeof cpuCount !== 'number' || !Number.isFinite(cpuCount) || cpuCount < 0.1 || cpuCount > 2 ||
      !Number.isSafeInteger(pidsLimit) || pidsLimit < 4 || pidsLimit > 128 ||
      !Number.isSafeInteger(tmpfsMb) || tmpfsMb < 4 || tmpfsMb > 128 ||
      !Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1 || maxInputBytes > 1048576 ||
      !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 1048576 ||
      !Number.isSafeInteger(maxBrokerCalls) || maxBrokerCalls < 0 || maxBrokerCalls > 32 ||
      !Number.isSafeInteger(maxBrokerInputBytes) || maxBrokerInputBytes < 1 || maxBrokerInputBytes > 1048576) {
    throw new RangeError('Container tool limits are outside the supported range.');
  }
  if (!Array.isArray(options.allowedCapabilities ?? []) ||
      (options.allowedCapabilities ?? []).length > 32 ||
      !(options.allowedCapabilities ?? []).every(name => typeof name === 'string' && CAPABILITY_PATTERN.test(name)) ||
      new Set(options.allowedCapabilities ?? []).size !== (options.allowedCapabilities ?? []).length) {
    throw new TypeError('Allowed host capabilities must be a unique list of exact capability names.');
  }
  const allowedCapabilities = [...(options.allowedCapabilities ?? [])];
  if (allowedCapabilities.length > 0 && (!capabilityBroker ||
      typeof capabilityBroker.dispatch !== 'function' || typeof capabilityBroker.has !== 'function')) {
    throw new TypeError('A host capability broker is required for allowed capabilities.');
  }
  if (capabilityBroker && allowedCapabilities.some(name => !capabilityBroker.has(name))) {
    throw new TypeError('Every allowed host capability must be registered in the broker.');
  }
  if (allowedCapabilities.length === 0 && capabilityBroker && maxBrokerCalls > 0) {
    // A broker without an explicit guest capability allowlist intentionally exposes nothing.
  }
  const runtime = options.runtime ?? 'docker';
  const onDiagnostic = options.onDiagnostic;
  if (onDiagnostic !== undefined && typeof onDiagnostic !== 'function') {
    throw new TypeError('Container diagnostics must be a trusted callback.');
  }
  if (typeof runtime !== 'string' || runtime.length === 0) {
    throw new TypeError('A container runtime executable is required.');
  }
  if (capabilityBroker?.singleUse === true && maxBrokerCalls !== 1) {
    throw new RangeError('Approval-bound broker handlers permit exactly one capability call.');
  }
  if (allowedCapabilities.length > 0 && maxBrokerCalls === 0) {
    throw new RangeError('Brokered capabilities require a positive call limit.');
  }
  return {
    image, modulePath, exportName, timeoutMs, memoryMb, maxHeapMb,
    cpuCount, pidsLimit, tmpfsMb, maxInputBytes, maxOutputBytes,
    maxBrokerCalls, maxBrokerInputBytes, allowedCapabilities,
    capabilityBroker, runtime, onDiagnostic
  };
}

function runQuiet(runtime, args) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(runtime, args, { stdio: 'ignore', shell: false });
    } catch {
      resolve(false);
      return;
    }
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
}

async function killNamedContainer(runtime, name, child) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (await runQuiet(runtime, ['kill', '--signal=KILL', name])) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  try { child.kill('SIGKILL'); } catch {}
}

function writeLine(stream, value) {
  return new Promise((resolve, reject) => {
    const line = JSON.stringify(value) + '\n';
    stream.write(line, error => error ? reject(error) : resolve());
  });
}

/**
 * Run a trusted, image-baked tool module inside a locked-down Docker container.
 * Optional host capabilities are explicit, allowlisted and authorized per call.
 */
export function createContainerToolHandler(options) {
  const config = validateOptions(options);
  return async function runInContainer(input, context = {}) {
    const inputJson = serialize(input, config.maxInputBytes, 'Container tool input');
    const contextJson = serialize({
      agentId: context.agentId,
      agentName: context.agentName,
      toolName: context.toolName,
      principal: context.principal,
      resource: context.resource
    }, config.maxInputBytes, 'Container tool context');
    const request = {
      type: 'invoke',
      modulePath: config.modulePath,
      exportName: config.exportName,
      input: JSON.parse(inputJson),
      context: JSON.parse(contextJson),
      maxOutputBytes: config.maxOutputBytes,
      allowedCapabilities: config.allowedCapabilities,
      maxBrokerCalls: config.maxBrokerCalls,
      maxBrokerInputBytes: config.maxBrokerInputBytes
    };
    const requestJson = JSON.stringify(request);
    if (Buffer.byteLength(requestJson, 'utf8') > config.maxInputBytes) {
      throw new RangeError('Container tool request exceeds the configured byte limit.');
    }

    const name = 'vundeka-agent-' + randomUUID();
    const args = [
      'run', '--interactive', '--rm', '--pull=never', '--name', name,
      '--label', 'com.vundeka.agent-runner=true',
      '--network=none',
      '--ipc=private',
      '--cgroupns=private',
      '--read-only',
      '--user=65532:65532',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--pids-limit=' + config.pidsLimit,
      '--memory=' + config.memoryMb + 'm',
      '--memory-swap=' + config.memoryMb + 'm',
      '--oom-kill-disable=false',
      '--cpus=' + String(config.cpuCount),
      '--ulimit=nofile=64:64',
      '--ulimit=core=0',
      '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=' + config.tmpfsMb + 'm',
      '--log-driver=none',
      '--env=NODE_ENV=production',
      '--env=HOME=/tmp',
      '--env=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      '--workdir=/tmp',
      '--entrypoint=/usr/local/bin/node',
      config.image,
      '--max-old-space-size=' + config.maxHeapMb,
      '/opt/vundeka/container-worker.js'
    ];

    return new Promise((resolveResult, rejectResult) => {
      let child;
      let settled = false;
      let timer;
      const brokerAbortController = new AbortController();
      let stdoutPending = Buffer.alloc(0);
      let stdoutBytes = 0;
      let stderr = Buffer.alloc(0);
      let finalResult;
      let brokerCallCount = 0;
      const seenRequestIds = new Set();
      const maxProtocolBytes = config.maxOutputBytes +
        config.maxBrokerCalls * (config.maxBrokerInputBytes + 2048) + 16384;
      const cleanup = () => {
        clearTimeout(timer);
        context.signal?.removeEventListener('abort', abort);
      };
      const fail = (error, terminate = true) => {
        if (settled) return;
        settled = true;
        if (!brokerAbortController.signal.aborted) brokerAbortController.abort(error);
        cleanup();
        if (terminate && child && child.exitCode === null && child.signalCode === null) {
          void killNamedContainer(config.runtime, name, child);
        }
        rejectResult(error);
      };
      const abort = () => fail(context.signal?.reason instanceof Error
        ? context.signal.reason : new Error('Container tool execution aborted'));

      const sendBrokerResult = async (requestId, ok, result) => {
        if (settled || !child || child.stdin.destroyed) return;
        try {
          await writeLine(child.stdin, ok
            ? { type: 'broker_result', requestId, ok: true, result }
            : { type: 'broker_result', requestId, ok: false, reason: 'capability_denied' });
        } catch {
          fail(new Error('Container capability response could not be delivered.'));
        }
      };

      const handleBrokerCall = async message => {
        if (brokerCallCount >= config.maxBrokerCalls ||
            typeof message.requestId !== 'string' ||
            !/^b[1-9][0-9]{0,3}$/.test(message.requestId) ||
            seenRequestIds.has(message.requestId) ||
            typeof message.capability !== 'string' ||
            !config.allowedCapabilities.includes(message.capability)) {
          fail(new Error('Container requested an invalid or unauthorized host capability.'));
          return;
        }
        let brokerInput;
        try {
          brokerInput = JSON.parse(serialize(message.input, config.maxBrokerInputBytes, 'Broker request'));
        } catch {
          fail(new RangeError('Container capability request is invalid or too large.'));
          return;
        }
        brokerCallCount += 1;
        seenRequestIds.add(message.requestId);
        try {
          const result = await config.capabilityBroker.dispatch(message.capability, brokerInput, {
            agentId: context.agentId,
            agentName: context.agentName,
            toolName: context.toolName,
            principal: context.principal,
            resource: context.resource,
            signal: brokerAbortController.signal,
            ...(context[AGENT_AUTHORITY_CONTEXT] === AGENT_AUTHORITY_CONTEXT
              ? { [AGENT_AUTHORITY_CONTEXT]: AGENT_AUTHORITY_CONTEXT }
              : {}),
            ...(context[AGENT_APPROVAL_CONTEXT]
              ? { [AGENT_APPROVAL_CONTEXT]: context[AGENT_APPROVAL_CONTEXT] }
              : {})
          });
          const responseJson = serialize(result, config.maxBrokerInputBytes, 'Broker response');
          await sendBrokerResult(message.requestId, true, JSON.parse(responseJson));
        } catch {
          await sendBrokerResult(message.requestId, false);
        }
      };

      const handleEvent = message => {
        if (!message || typeof message !== 'object' || Array.isArray(message)) return;
        if (message.type === 'broker_call') {
          void handleBrokerCall(message);
          return;
        }
        if (message.type === 'result') {
          if (finalResult !== undefined) {
            fail(new Error('Container returned multiple final results.'));
            return;
          }
          if (message.ok !== true || !Object.hasOwn(message, 'result')) {
            finalResult = { ok: false };
          } else {
            try {
              const json = serialize(message.result, config.maxOutputBytes, 'Container result');
              finalResult = { ok: true, result: JSON.parse(json) };
            } catch {
              fail(new RangeError('Container tool result exceeded its configured output limit.'));
              return;
            }
          }
          if (child && !child.stdin.destroyed) child.stdin.end();
        }
      };

      const onStdout = chunk => {
        if (settled) return;
        stdoutBytes += chunk.length;
        if (stdoutBytes > maxProtocolBytes) {
          fail(new RangeError('Container protocol stream exceeded its configured byte budget.'));
          return;
        }
        stdoutPending = Buffer.concat([stdoutPending, chunk]);
        if (stdoutPending.length > config.maxOutputBytes + config.maxBrokerInputBytes + 8192) {
          fail(new RangeError('Container emitted an oversized protocol frame.'));
          return;
        }
        let newline;
        while ((newline = stdoutPending.indexOf(10)) !== -1) {
          const line = stdoutPending.subarray(0, newline).toString('utf8').replace(/\r$/, '');
          stdoutPending = stdoutPending.subarray(newline + 1);
          if (!line.startsWith(EVENT_PREFIX)) continue;
          try {
            handleEvent(JSON.parse(line.slice(EVENT_PREFIX.length)));
          } catch {
            fail(new Error('Container emitted malformed protocol data.'));
            return;
          }
        }
      };

      if (context.signal?.aborted) {
        rejectResult(context.signal.reason instanceof Error
          ? context.signal.reason : new Error('Container tool execution aborted'));
        return;
      }
      try {
        child = spawn(config.runtime, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
      } catch {
        rejectResult(new Error('Container runtime could not be started.'));
        return;
      }
      child.once('error', () => fail(new Error('Container runtime could not be started.'), false));
      child.stderr.on('data', chunk => {
        if (stderr.length < 4096) stderr = Buffer.concat([stderr, chunk.subarray(0, 4096 - stderr.length)]);
      });
      child.stdout.on('data', onStdout);
      child.once('close', code => {
        if (settled) return;
        cleanup();
        if (code !== 0) {
          settled = true;
          if (!brokerAbortController.signal.aborted) brokerAbortController.abort(new Error('Container exited before successful completion'));
          if (config.onDiagnostic) {
            try { config.onDiagnostic(stderr.toString('utf8').slice(0, 4096)); } catch {}
          }
          rejectResult(new Error('Container tool execution failed or the container policy could not be enforced.'));
          return;
        }
        if (!finalResult || finalResult.ok !== true) {
          settled = true;
          rejectResult(new Error('Container tool returned no successful final result.'));
          return;
        }
        settled = true;
        if (!brokerAbortController.signal.aborted) brokerAbortController.abort(new Error('Container execution completed'));
        resolveResult(finalResult.result);
      });
      context.signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => fail(new Error('Container tool execution timed out.')), config.timeoutMs);
      child.stdin.on('error', () => fail(new Error('Container input channel failed.')));
      child.stdin.write(requestJson + '\n', error => {
        if (error) fail(new Error('Container invocation request could not be delivered.'));
      });
    });
  };
}
