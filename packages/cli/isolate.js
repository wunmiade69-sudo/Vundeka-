import { spawn } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { constants as fsConstants, realpathSync } from 'node:fs';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const TOOLCHAIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKER_PATH = fileURLToPath(new URL('./build-worker.mjs', import.meta.url));
const NODE_EXECUTABLE = realpathSync(process.execPath);

export const DEFAULT_BUILD_PROCESS_LIMITS = Object.freeze({
  timeoutMs: 120_000,
  memoryMb: 768,
  maxOutputBytes: 1_048_576
});

const HARD_BUILD_PROCESS_LIMITS = Object.freeze({
  timeoutMs: 300_000,
  memoryMb: 4096,
  maxOutputBytes: 4_194_304
});

export const DEFAULT_KERNEL_RESOURCE_LIMITS = Object.freeze({
  maxFileSizeMb: 512,
  maxOpenFiles: 256
});

const HARD_KERNEL_RESOURCE_LIMITS = Object.freeze({
  cpuTimeSeconds: 600,
  maxAddressSpaceMb: 16_384,
  maxFileSizeMb: 8192,
  maxOpenFiles: 4096
});

function validateLimits(input = {}) {
  const limits = {};
  for (const [key, fallback] of Object.entries(DEFAULT_BUILD_PROCESS_LIMITS)) {
    const value = input[key] ?? fallback;
    if (!Number.isSafeInteger(value) || value < 1 || value > HARD_BUILD_PROCESS_LIMITS[key]) {
      throw new RangeError(`${key} must be an integer between 1 and ${HARD_BUILD_PROCESS_LIMITS[key]}.`);
    }
    limits[key] = value;
  }
  return Object.freeze(limits);
}

async function findBubblewrap() {
  for (const candidate of ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap']) {
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

async function findPrlimit() {
  const candidates = ['/usr/bin/prlimit', '/bin/prlimit', '/usr/sbin/prlimit', '/sbin/prlimit'];
  for (const directory of (process.env.PATH || '').split(delimiter)) {
    if (directory) candidates.push(resolve(directory, 'prlimit'));
  }
  for (const candidate of new Set(candidates)) {
    try { await access(candidate, fsConstants.X_OK); return candidate; } catch {}
  }
  return null;
}

export async function getKernelResourceSupport() {
  if (process.platform !== 'linux') return { platform: process.platform, available: false, limiter: null, reason: 'unsupported-platform' };
  const limiter = await findPrlimit();
  return limiter
    ? { platform: process.platform, available: true, limiter: 'prlimit', executable: limiter }
    : { platform: process.platform, available: false, limiter: null, reason: 'prlimit-not-installed' };
}

function resolveKernelResourceLimits(input = {}, buildLimits) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('kernelResourceLimits must be an object.');
  const allowed = new Set(['cpuTimeSeconds', 'maxAddressSpaceMb', 'maxFileSizeMb', 'maxOpenFiles']);
  const unknown = Object.keys(input).filter(key => !allowed.has(key));
  if (unknown.length) throw new RangeError(`Unknown kernel resource limit(s): ${unknown.join(', ')}.`);
  const defaults = {
    cpuTimeSeconds: Math.min(600, Math.max(1, Math.ceil(buildLimits.timeoutMs / 1000) + 1)),
    maxAddressSpaceMb: Math.max(4096, buildLimits.memoryMb + 1024),
    maxFileSizeMb: DEFAULT_KERNEL_RESOURCE_LIMITS.maxFileSizeMb,
    maxOpenFiles: DEFAULT_KERNEL_RESOURCE_LIMITS.maxOpenFiles
  };
  const limits = {};
  for (const [name, fallback] of Object.entries(defaults)) {
    const value = input[name] ?? fallback;
    const maximum = HARD_KERNEL_RESOURCE_LIMITS[name];
    const minimum = name === 'maxOpenFiles' ? 32 : 1;
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new RangeError(`${name} must be an integer between ${minimum} and ${maximum}.`);
    }
    limits[name] = value;
  }
  if (limits.maxAddressSpaceMb < buildLimits.memoryMb + 256) {
    throw new RangeError('maxAddressSpaceMb must be at least memoryMb + 256 to leave room for the Node.js runtime.');
  }
  return Object.freeze(limits);
}

function createPrlimitArguments(limits) {
  const mebibyte = 1024 * 1024;
  return [
    `--cpu=${limits.cpuTimeSeconds}:${limits.cpuTimeSeconds + 1}`,
    `--as=${limits.maxAddressSpaceMb * mebibyte}:${limits.maxAddressSpaceMb * mebibyte}`,
    `--fsize=${limits.maxFileSizeMb * mebibyte}:${limits.maxFileSizeMb * mebibyte}`,
    `--nofile=${limits.maxOpenFiles}:${limits.maxOpenFiles}`,
    '--core=0:0', '--'
  ];
}

function selectedEnvironment(manifest, temporaryDirectory) {
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    LANG: process.env.LANG || 'C.UTF-8',
    TZ: process.env.TZ || 'UTC',
    NODE_ENV: 'production',
    HOME: resolve(temporaryDirectory, 'home'),
    TMPDIR: temporaryDirectory
  };

  for (const name of Object.values(manifest?.publicEnv || {})) {
    if (typeof name === 'string' && /^[A-Z_][A-Z0-9_]{0,127}$/.test(name) &&
        typeof process.env[name] === 'string') {
      env[name] = process.env[name];
    }
  }
  return env;
}

function sandboxCommand({ bwrap, cwd, payloadArgument, memoryMb, env }) {
  const sandboxArgs = [
    '--die-with-parent',
    '--new-session',
    '--unshare-all',
    '--ro-bind', '/', '/',
    '--bind', cwd, '/workspace',
    '--ro-bind', TOOLCHAIN_ROOT, '/vundeka',
    '--tmpfs', '/tmp',
    '--ro-bind', NODE_EXECUTABLE, '/tmp/vundeka-node',
    '--tmpfs', '/home',
    '--tmpfs', '/root',
    '--proc', '/proc',
    '--dev', '/dev'
  ];

  for (const hiddenPath of ['/run', '/mnt', '/media', '/srv', '/var/tmp']) {
    sandboxArgs.push('--tmpfs', hiddenPath);
  }

  sandboxArgs.push(
    '--chdir', '/workspace',
    '--setenv', 'HOME', '/tmp',
    '--setenv', 'TMPDIR', '/tmp',
    '--setenv', 'PATH', env.PATH,
    '--setenv', 'LANG', env.LANG,
    '--setenv', 'TZ', env.TZ,
    '--setenv', 'NODE_ENV', 'production'
  );

  for (const [name, value] of Object.entries(env)) {
    if (['PATH', 'LANG', 'TZ', 'HOME', 'TMPDIR', 'NODE_ENV'].includes(name)) continue;
    sandboxArgs.push('--setenv', name, value);
  }

  sandboxArgs.push(
    '--',
    '/tmp/vundeka-node',
    `--max-old-space-size=${memoryMb}`,
    '--max-semi-space-size=16',
    '/vundeka/packages/cli/build-worker.mjs',
    payloadArgument
  );
  return { command: bwrap, args: sandboxArgs, cwd: undefined };
}

/**
 * Run a Node worker with an explicit wall-clock limit, bounded output and a V8
 * heap ceiling. In sandbox mode, Linux bubblewrap additionally isolates the
 * process namespaces, denies network access, hides host home/temp directories,
 * mounts the project read-write and mounts the Vundeka toolchain read-only.
 */
export async function runNodeWorker({
  workerPath,
  cwd = process.cwd(),
  payload = {},
  manifest = null,
  timeoutMs,
  memoryMb,
  maxOutputBytes,
  sandbox = false,
  kernelLimitsMode = 'auto',
  kernelResourceLimits = {}
} = {}) {
  if (!workerPath) throw new TypeError('workerPath is required.');
  const projectRoot = resolve(cwd);
  const worker = resolve(workerPath);
  const limits = validateLimits({ timeoutMs, memoryMb, maxOutputBytes });
  if (!['auto', 'required', 'off'].includes(kernelLimitsMode)) throw new RangeError('kernelLimitsMode must be auto, required or off.');
  const resolvedKernelLimits = resolveKernelResourceLimits(kernelResourceLimits, limits);
  const payloadJson = JSON.stringify(payload);
  if (Buffer.byteLength(payloadJson, 'utf8') > 262_144) {
    throw new RangeError('Build worker payload exceeds the 256 KiB limit.');
  }
  const payloadArgument = Buffer.from(payloadJson, 'utf8').toString('base64');

  if (sandbox && process.platform !== 'linux') {
    throw new Error('OS sandboxing with bubblewrap is available only on Linux. The build was not started.');
  }
  if (sandbox && worker !== WORKER_PATH) {
    throw new Error('Sandbox mode is restricted to the trusted Vundeka build worker.');
  }

  const bwrap = sandbox ? await findBubblewrap() : null;
  if (sandbox && !bwrap) {
    throw new Error('Sandbox mode requires bubblewrap (bwrap). Install it and retry; Vundeka will not silently fall back to an unsandboxed build.');
  }

  if (kernelLimitsMode === 'required' && process.platform !== 'linux') {
    throw new Error('Required kernel resource limits need Linux prlimit. The build was not started.');
  }
  const prlimit = kernelLimitsMode !== 'off' && process.platform === 'linux' ? await findPrlimit() : null;
  if (kernelLimitsMode === 'required' && !prlimit) {
    throw new Error('Required kernel resource limits need the prlimit utility. Install util-linux and retry; Vundeka will not silently run without kernel limits.');
  }

  const temporaryDirectory = await mkdtemp(resolve(tmpdir(), 'vundeka-build-worker-'));
  await import('node:fs/promises').then(({ mkdir }) => mkdir(resolve(temporaryDirectory, 'home'), { recursive: true }));
  const env = selectedEnvironment(manifest, temporaryDirectory);
  let command = process.execPath;
  let args = [
    `--max-old-space-size=${limits.memoryMb}`,
    '--max-semi-space-size=16',
    worker,
    payloadArgument
  ];
  let childCwd = projectRoot;

  if (sandbox) {
    const plan = sandboxCommand({
      bwrap,
      cwd: projectRoot,
      payloadArgument,
      memoryMb: limits.memoryMb,
      env
    });
    command = plan.command;
    args = plan.args;
    childCwd = plan.cwd;
  }

  if (prlimit) {
    args = [...createPrlimitArguments(resolvedKernelLimits), command, ...args];
    command = prlimit;
  }

  try {
    const result = await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(command, args, {
        cwd: childCwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32'
      });

      let stdout = '';
      let stderr = '';
      let outputBytes = 0;
      let settled = false;
      let timedOut = false;
      let overflow = false;

      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) rejectPromise(error);
        else resolvePromise(value);
      };

      const stop = reason => {
        if (settled) return;
        if (reason === 'timeout') timedOut = true;
        if (reason === 'overflow') overflow = true;
        if (process.platform !== 'win32' && child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
            return;
          } catch (error) {
            if (error.code !== 'ESRCH') {
              child.kill('SIGKILL');
              return;
            }
          }
        }
        child.kill('SIGKILL');
      };

      child.stdout.on('data', chunk => {
        outputBytes += chunk.length;
        if (outputBytes > limits.maxOutputBytes) {
          stop('overflow');
          return;
        }
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', chunk => {
        outputBytes += chunk.length;
        if (outputBytes > limits.maxOutputBytes) {
          stop('overflow');
          return;
        }
        stderr += chunk.toString('utf8');
      });
      child.on('error', error => finish(error));
      child.on('close', (code, signal) => {
        if (timedOut) {
          finish(new Error(`Build worker exceeded its ${limits.timeoutMs} ms wall-clock limit and was terminated.`));
        } else if (overflow) {
          finish(new Error(`Build worker output exceeded the ${limits.maxOutputBytes} byte capture limit and was terminated.`));
        } else if (code !== 0) {
          finish(new Error(`Build worker exited with code ${code ?? 'unknown'}${signal ? ` (${signal})` : ''}: ${stderr.trim().slice(-4000)}`));
        } else {
          finish(null, { stdout, stderr, code });
        }
      });

      const timer = setTimeout(() => stop('timeout'), limits.timeoutMs);
      timer.unref?.();
    });

    return {
      ...result,
      resourceControls: {
        kernelLimitsApplied: Boolean(prlimit),
        limiter: prlimit ? 'prlimit' : null,
        mode: prlimit ? 'kernel-enforced' : 'runtime-only',
        reason: prlimit ? null : (kernelLimitsMode === 'off' ? 'disabled' : process.platform !== 'linux' ? 'unsupported-platform' : 'prlimit-not-installed'),
        limits: prlimit ? resolvedKernelLimits : null
      }
    };
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

/** Execute a production build in the bounded worker process. */
export async function runIsolatedBuild(options = {}) {
  const cwd = resolve(options.cwd || process.cwd());
  const manifest = options.manifest || null;
  const payload = {
    cwd,
    input: options.input,
    outputDir: options.outputDir || 'dist',
    envFile: options.envFile || null,
    manifest
  };
  const workerResult = await runNodeWorker({
    workerPath: WORKER_PATH,
    cwd,
    payload,
    manifest,
    timeoutMs: options.timeoutMs,
    memoryMb: options.memoryMb,
    maxOutputBytes: options.maxOutputBytes,
    sandbox: options.sandbox === true,
    kernelLimitsMode: options.kernelLimitsMode || 'auto',
    kernelResourceLimits: options.kernelResourceLimits || {}
  });

  let envelope;
  try {
    envelope = JSON.parse(workerResult.stdout);
  } catch {
    throw new Error('Build worker returned an invalid response.');
  }
  if (!envelope || typeof envelope !== 'object') throw new Error('Build worker returned an invalid response.');
  if (!envelope.ok) throw new Error(envelope.error || 'Build worker failed.');
  return { ...envelope.result, resourceControls: workerResult.resourceControls };
}
