import { fork } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAbsolute, resolve } from 'node:path';

const WORKER_PATH = fileURLToPath(new URL('./process-worker.js', import.meta.url));
const EXPORT_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;
const ENV_KEY_PATTERN = /^[A-Z_][A-Z0-9_]{0,63}$/;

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

function moduleUrl(value) {
  if (value instanceof URL) {
    if (value.protocol !== 'file:') throw new TypeError('Process tool modules must use file URLs.');
    return value.href;
  }
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('A trusted absolute module path or file URL is required.');
  }
  if (value.startsWith('file:')) return new URL(value).href;
  if (!isAbsolute(value)) throw new TypeError('Process tool module paths must be absolute.');
  return pathToFileURL(resolve(value)).href;
}

/**
 * Runs a trusted host-tool module export in a fresh Node child process.
 * This provides process separation and hard termination, not an OS sandbox.
 */
export function createProcessToolHandler(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Process tool options must be an object.');
  }
  const target = moduleUrl(options.module);
  const exportName = options.exportName ?? 'default';
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxHeapMb = options.maxHeapMb ?? 64;
  const maxInputBytes = options.maxInputBytes ?? 65536;
  const maxOutputBytes = options.maxOutputBytes ?? 65536;
  const env = options.env ?? {};
  if (typeof exportName !== 'string' || !EXPORT_PATTERN.test(exportName)) {
    throw new TypeError('A valid module export name is required.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000 ||
      !Number.isSafeInteger(maxHeapMb) || maxHeapMb < 16 || maxHeapMb > 512 ||
      !Number.isSafeInteger(maxInputBytes) || maxInputBytes < 1 || maxInputBytes > 1048576 ||
      !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 1048576) {
    throw new RangeError('Process tool limits are outside the supported range.');
  }
  if (!env || typeof env !== 'object' || Array.isArray(env) ||
      Object.entries(env).some(([key, value]) =>
        !ENV_KEY_PATTERN.test(key) || typeof value !== 'string' || value.length > 4096)) {
    throw new TypeError('Process tool environment must be an explicit string-only allowlist.');
  }
  const childEnv = Object.freeze({ PATH: process.env.PATH || '', NODE_ENV: 'production', ...env });

  return async function runInChildProcess(input, context = {}) {
    const inputJson = serialize(input, maxInputBytes, 'Process tool input');
    const contextJson = serialize({
      agentName: context.agentName, toolName: context.toolName,
      principal: context.principal, resource: context.resource
    }, maxInputBytes, 'Process tool context');

    return new Promise((resolveResult, rejectResult) => {
      const child = fork(WORKER_PATH, [], {
        cwd: process.cwd(), env: { ...childEnv },
        execArgv: ['--max-old-space-size=' + maxHeapMb],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'json'
      });
      let settled = false;
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        context.signal?.removeEventListener('abort', abort);
        child.removeAllListeners('message');
        child.removeAllListeners('error');
        child.removeAllListeners('exit');
      };
      const stop = error => {
        if (settled) return;
        settled = true;
        cleanup();
        try { child.kill('SIGKILL'); } catch {}
        rejectResult(error);
      };
      const abort = () => stop(context.signal?.reason instanceof Error
        ? context.signal.reason : new Error('Process tool execution aborted'));
      child.once('message', message => {
        if (settled) return;
        if (!message || message.ok !== true || typeof message.json !== 'string') {
          stop(new Error('Process tool execution failed.'));
          return;
        }
        if (Buffer.byteLength(message.json, 'utf8') > maxOutputBytes) {
          stop(new RangeError('Process tool output exceeds the configured byte limit.'));
          return;
        }
        let result;
        try { result = JSON.parse(message.json); } catch {
          stop(new Error('Process tool returned invalid JSON.'));
          return;
        }
        settled = true;
        cleanup();
        try { child.kill(); } catch {}
        resolveResult(result);
      });
      child.once('error', () => stop(new Error('Process tool worker could not start.')));
      child.once('exit', code => {
        if (!settled) stop(new Error(code === 0
          ? 'Process tool exited without a result.' : 'Process tool worker exited unexpectedly.'));
      });
      if (context.signal?.aborted) { abort(); return; }
      context.signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => stop(new Error('Process tool execution timed out.')), timeoutMs);
      child.send({ type: 'invoke', moduleUrl: target, exportName, inputJson, contextJson, maxOutputBytes }, error => {
        if (error) stop(new Error('Process tool request could not be delivered.'));
      });
    });
  };
}
