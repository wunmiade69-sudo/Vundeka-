import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const DIGEST_IMAGE = /^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/;
const LOCAL_IMAGE_ID = /^[a-f0-9]{64}$/;
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;
const MODULE_PATH_PATTERN = /^\/opt\/vundeka\/tools\/[A-Za-z0-9_./@+-]+$/;
const PREFIX = '__VUNDEKA_AGENT_RESULT__:';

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
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000 ||
      !Number.isSafeInteger(memoryMb) || memoryMb < 64 || memoryMb > 2048 ||
      !Number.isSafeInteger(maxHeapMb) || maxHeapMb < 16 || maxHeapMb > 512 ||
      maxHeapMb + 32 > memoryMb ||
      typeof cpuCount !== 'number' || !Number.isFinite(cpuCount) || cpuCount < 0.1 || cpuCount > 2 ||
      !Number.isSafeInteger(pidsLimit) || pidsLimit < 4 || pidsLimit > 128 ||
      !Number.isSafeInteger(tmpfsMb) || tmpfsMb < 4 || tmpfsMb > 128 ||
      !Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1 || maxInputBytes > 1048576 ||
      !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 1048576) {
    throw new RangeError('Container tool limits are outside the supported range.');
  }
  const runtime = options.runtime ?? 'docker';
  const onDiagnostic = options.onDiagnostic;
  if (onDiagnostic !== undefined && typeof onDiagnostic !== 'function') {
    throw new TypeError('Container diagnostics must be a trusted callback.');
  }
  if (typeof runtime !== 'string' || runtime.length === 0) {
    throw new TypeError('A container runtime executable is required.');
  }
  return {
    image, modulePath, exportName, timeoutMs, memoryMb, maxHeapMb,
    cpuCount, pidsLimit, tmpfsMb, maxInputBytes, maxOutputBytes, runtime, onDiagnostic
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
  // A timeout can race container creation; retry briefly while the docker run
  // client remains alive so the container is killed even if the first attempt
  // observes "No such container".
  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (await runQuiet(runtime, ['kill', '--signal=KILL', name])) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  try { child.kill('SIGKILL'); } catch {}
}

/**
 * Run a trusted, image-baked tool module inside a locked-down Docker container.
 * Requires a trusted image pinned by registry digest or local image ID.
 */
export function createContainerToolHandler(options) {
  const config = validateOptions(options);
  return async function runInContainer(input, context = {}) {
    const inputJson = serialize(input, config.maxInputBytes, 'Container tool input');
    const contextJson = serialize({
      agentName: context.agentName,
      toolName: context.toolName,
      principal: context.principal,
      resource: context.resource
    }, config.maxInputBytes, 'Container tool context');
    const request = JSON.stringify({
      modulePath: config.modulePath,
      exportName: config.exportName,
      input: JSON.parse(inputJson),
      context: JSON.parse(contextJson),
      maxOutputBytes: config.maxOutputBytes
    });
    if (Buffer.byteLength(request, 'utf8') > config.maxInputBytes) {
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
      let stdout = Buffer.alloc(0);
      let stderr = Buffer.alloc(0);
      const cleanup = () => {
        clearTimeout(timer);
        context.signal?.removeEventListener('abort', abort);
      };
      const fail = (error, terminate = true) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (terminate && child && child.exitCode === null && child.signalCode === null) {
          void killNamedContainer(config.runtime, name, child);
        }
        rejectResult(error);
      };
      const abort = () => fail(context.signal?.reason instanceof Error
        ? context.signal.reason : new Error('Container tool execution aborted'));

      if (context.signal?.aborted) {
        rejectResult(context.signal.reason instanceof Error
          ? context.signal.reason : new Error('Container tool execution aborted'));
        return;
      }
      try {
        child = spawn(config.runtime, args, {
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false
        });
      } catch {
        rejectResult(new Error('Container runtime could not be started.'));
        return;
      }
      child.once('error', () => fail(new Error('Container runtime could not be started.'), false));
      child.stderr.on('data', chunk => {
        if (stderr.length < 4096) stderr = Buffer.concat([stderr, chunk.subarray(0, 4096 - stderr.length)]);
      });
      child.stdout.on('data', chunk => {
        if (settled) return;
        stdout = Buffer.concat([stdout, chunk]);
        if (stdout.length > config.maxOutputBytes + 4096) {
          fail(new RangeError('Container tool output exceeded the configured byte limit.'));
        }
      });
      child.once('close', code => {
        if (settled) return;
        cleanup();
        if (code !== 0) {
          settled = true;
          if (config.onDiagnostic) {
            try { config.onDiagnostic(stderr.toString('utf8').slice(0, 4096)); } catch {}
          }
          rejectResult(new Error('Container tool execution failed or the container policy could not be enforced.'));
          return;
        }
        const lines = stdout.toString('utf8').split(/\r?\n/);
        const resultLine = [...lines].reverse().find(line => line.startsWith(PREFIX));
        if (!resultLine) {
          settled = true;
          rejectResult(new Error('Container tool returned no valid protocol result.'));
          return;
        }
        let payload;
        try { payload = JSON.parse(resultLine.slice(PREFIX.length)); } catch {
          settled = true;
          rejectResult(new Error('Container tool returned malformed protocol data.'));
          return;
        }
        if (!payload || payload.ok !== true || !Object.hasOwn(payload, 'result')) {
          settled = true;
          rejectResult(new Error('Container tool execution failed.'));
          return;
        }
        settled = true;
        resolveResult(payload.result);
      });
      context.signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => fail(new Error('Container tool execution timed out.')), config.timeoutMs);
      child.stdin.on('error', () => {});
      child.stdin.end(request);
    });
  };
}
