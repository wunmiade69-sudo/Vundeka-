import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getKernelResourceSupport, runIsolatedBuild, runNodeWorker } from '../packages/cli/isolate.js';

async function workerFile(t, source) {
  const directory = await mkdtemp(resolve(tmpdir(), 'vundeka-isolation-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workerPath = resolve(directory, 'worker.mjs');
  await writeFile(workerPath, source);
  return workerPath;
}

test('bounded worker executes without a shell and returns captured output', async t => {
  const workerPath = await workerFile(t, `
    const payload = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8'));
    process.stdout.write(JSON.stringify({ value: payload.value, shell: false }));
  `);
  const result = await runNodeWorker({
    workerPath,
    payload: { value: 'vundeka' },
    timeoutMs: 5000,
    memoryMb: 256,
    maxOutputBytes: 2048
  });
  assert.deepEqual(JSON.parse(result.stdout), { value: 'vundeka', shell: false });
  assert.equal(result.code, 0);
});

test('worker is terminated when its wall-clock budget is exceeded', async t => {
  const workerPath = await workerFile(t, 'while (true) {}');
  await assert.rejects(
    runNodeWorker({ workerPath, timeoutMs: 500, memoryMb: 256, maxOutputBytes: 2048 }),
    /wall-clock limit and was terminated/
  );
});

test('worker is terminated when combined stdout and stderr exceed the capture budget', async t => {
  const workerPath = await workerFile(t, `
    process.stdout.write('x'.repeat(4096));
    setInterval(() => {}, 1000);
  `);
  await assert.rejects(
    runNodeWorker({ workerPath, timeoutMs: 5000, memoryMb: 256, maxOutputBytes: 1024 }),
    /output exceeded the 1024 byte capture limit/
  );
});

test('invalid worker limits are rejected before process creation', async t => {
  const workerPath = await workerFile(t, 'process.stdout.write("should not run")');
  await assert.rejects(
    runNodeWorker({ workerPath, timeoutMs: 999_999 }),
    /timeoutMs must be an integer between 1 and 300000/
  );
});
test('timeout terminates descendants in the build worker process group', async t => {
  const directory = await mkdtemp(resolve(tmpdir(), 'vundeka-worker-group-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workerPath = resolve(directory, 'worker.mjs');
  const markerPath = resolve(directory, 'child-survived.txt');
  const markerUrl = pathToFileURL(markerPath).href;
  await writeFile(workerPath, `
    import { spawn } from 'node:child_process';
    const marker = ${JSON.stringify(markerUrl)};
    spawn(process.execPath, ['--input-type=module', '-e',
      \`setTimeout(async () => { const fs = await import('node:fs/promises'); await fs.writeFile(new URL(\${JSON.stringify(marker)}, import.meta.url), 'survived'); }, 900); setInterval(() => {}, 1000);\`
    ], { stdio: 'ignore' });
    setInterval(() => {}, 1000);
  `);

  await assert.rejects(
    runNodeWorker({ workerPath, timeoutMs: 250, memoryMb: 256, maxOutputBytes: 2048 }),
    /wall-clock limit and was terminated/
  );
  await new Promise(resolvePromise => setTimeout(resolvePromise, 1100));
  await assert.rejects(stat(markerPath), { code: 'ENOENT' });
});
test('production build completes through the bounded worker process', async t => {
  const cwd = await mkdtemp(resolve(tmpdir(), 'vundeka-isolated-build-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(resolve(cwd, 'src'), { recursive: true });
  const manifest = {
    name: 'isolated-build-demo',
    version: '0.1.0',
    language: 'vundeka',
    entry: 'src/main.paxi'
  };
  await writeFile(resolve(cwd, 'vundeka.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(resolve(cwd, 'src/main.paxi'), [
    'import UI from "paxi/ui"',
    'app IsolatedBuildDemo {',
    '  page Home {',
    '    text("Built by an isolated Vundeka worker")',
    '  }',
    '}',
    ''
  ].join('\n'));

  const result = await runIsolatedBuild({ cwd, input: manifest.entry, manifest });
  assert.equal(result.success, true);
  assert.equal(result.bundle.singleFile, true);
  assert.equal(result.bundle.minified, true);
  const bundle = await readFile(resolve(cwd, 'dist/app.js'), 'utf8');
  assert.match(bundle, /Built by an isolated Vundeka worker/);
});

test('sandbox mode rejects an untrusted worker path instead of running it unsandboxed', async t => {
  const workerPath = await workerFile(t, 'process.stdout.write("must not run")');
  await assert.rejects(
    runNodeWorker({ workerPath, sandbox: true }),
    /OS sandboxing with bubblewrap is available only on Linux|Sandbox mode is restricted to the trusted Vundeka build worker/
  );
});


test('Linux build workers receive kernel-enforced process resource limits when prlimit is available', async t => {
  const support = await getKernelResourceSupport();
  if (!support.available) t.skip('Linux prlimit is not available on this runner.');

  const workerPath = await workerFile(t, `
    import { readFileSync } from 'node:fs';
    process.stdout.write(readFileSync('/proc/self/limits', 'utf8'));
  `);
  const result = await runNodeWorker({
    workerPath,
    timeoutMs: 5000,
    memoryMb: 256,
    maxOutputBytes: 8192,
    kernelLimitsMode: 'required',
    kernelResourceLimits: {
      cpuTimeSeconds: 3,
      maxAddressSpaceMb: 2048,
      maxFileSizeMb: 8,
      maxOpenFiles: 64
    }
  });

  assert.equal(result.resourceControls.kernelLimitsApplied, true);
  assert.equal(result.resourceControls.limiter, 'prlimit');
  assert.equal(result.resourceControls.mode, 'kernel-enforced');
  assert.match(result.stdout, /Max cpu time\\s+3\\s+4\\s+seconds/);
  assert.match(result.stdout, /Max address space\\s+2147483648\\s+2147483648\\s+bytes/);
  assert.match(result.stdout, /Max file size\\s+8388608\\s+8388608\\s+bytes/);
  assert.match(result.stdout, /Max open files\\s+64\\s+64\\s+files/);
  assert.match(result.stdout, /Max core file size\\s+0\\s+0\\s+bytes/);
});

test('kernel CPU-time ceilings terminate CPU-bound workers before the wall-clock timeout', async t => {
  const support = await getKernelResourceSupport();
  if (!support.available) t.skip('Linux prlimit is not available on this runner.');

  const workerPath = await workerFile(t, 'while (true) {}');
  await assert.rejects(
    runNodeWorker({
      workerPath,
      timeoutMs: 10_000,
      memoryMb: 256,
      maxOutputBytes: 2048,
      kernelLimitsMode: 'required',
      kernelResourceLimits: {
        cpuTimeSeconds: 1,
        maxAddressSpaceMb: 2048,
        maxFileSizeMb: 8,
        maxOpenFiles: 64
      }
    }),
    /SIGXCPU|SIGKILL/
  );
});

test('kernel resource limit configuration rejects invalid values and modes', async t => {
  const workerPath = await workerFile(t, 'process.stdout.write("must not run")');
  await assert.rejects(
    runNodeWorker({ workerPath, kernelLimitsMode: 'eventually' }),
    /kernelLimitsMode must be auto, required or off/
  );
  await assert.rejects(
    runNodeWorker({
      workerPath,
      kernelLimitsMode: 'required',
      kernelResourceLimits: { maxOpenFiles: 1 }
    }),
    /maxOpenFiles must be an integer between 32 and 4096/
  );
  await assert.rejects(
    runNodeWorker({
      workerPath,
      kernelLimitsMode: 'required',
      memoryMb: 512,
      kernelResourceLimits: { maxAddressSpaceMb: 512 }
    }),
    /maxAddressSpaceMb must be at least memoryMb \\+ 256/
  );
});

test('runtime-only mode is explicit when kernel limits are disabled', async t => {
  const workerPath = await workerFile(t, 'process.stdout.write("ok")');
  const result = await runNodeWorker({
    workerPath,
    timeoutMs: 5000,
    memoryMb: 256,
    maxOutputBytes: 2048,
    kernelLimitsMode: 'off'
  });
  assert.equal(result.stdout, 'ok');
  assert.equal(result.resourceControls.kernelLimitsApplied, false);
  assert.equal(result.resourceControls.mode, 'runtime-only');
  assert.equal(result.resourceControls.reason, 'disabled');
});
