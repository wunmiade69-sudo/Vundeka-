import test from 'node:test';
import assert from 'node:assert/strict';
import { createContainerToolHandler } from '../packages/agent/container-runner.js';

const image = process.env.VUNDEKA_AGENT_CONTAINER_TEST_IMAGE;
const configImage = image || 'a'.repeat(64);
const skip = !image ? 'Set VUNDEKA_AGENT_CONTAINER_TEST_IMAGE to a locally-built sandbox image ID.' : false;
const handler = options => createContainerToolHandler({
  image: configImage,
  modulePath: '/opt/vundeka/tools/example.mjs',
  exportName: 'inspectSandbox',
  onDiagnostic: message => process.stderr.write('[container-runner] ' + message + '\\n'),
  ...options
});

test('enforces container isolation: non-root, no capabilities, no-new-privileges, read-only root and no network', {
  skip
}, async () => {
  const report = await handler()({});
  assert.equal(report.uid, 65532);
  assert.equal(report.noNewPrivs, true);
  assert.equal(report.capEff, '0000000000000000');
  assert.equal(report.rootReadOnly, true);
  assert.equal(report.networkBlocked, true);
  assert.equal(report.pidsLimit, '16');
  assert.equal(report.memoryLimit, String(128 * 1024 * 1024));
  assert.equal(report.cpuLimit, '50000 100000');
});

test('runs tool code in a separate constrained container and returns structured output', {
  skip
}, async () => {
  const result = await createContainerToolHandler({
    image: configImage, modulePath: '/opt/vundeka/tools/example.mjs', exportName: 'echo'
  })({ value: 'sandboxed' });
  assert.deepEqual(result, { value: 'sandboxed', uid: 65532 });
});

test('kills the container when the execution deadline expires', {
  skip
}, async () => {
  const run = createContainerToolHandler({
    image: configImage, modulePath: '/opt/vundeka/tools/example.mjs', exportName: 'wait', timeoutMs: 5000
  });
  await assert.rejects(run({ delayMs: 30000 }), /timed out/);
});

test('kills the container when the host aborts', {
  skip
}, async () => {
  const controller = new AbortController();
  const run = createContainerToolHandler({
    image: configImage, modulePath: '/opt/vundeka/tools/example.mjs', exportName: 'wait', timeoutMs: 20000
  });
  const pending = run({ delayMs: 30000 }, { signal: controller.signal });
  setTimeout(() => controller.abort(new Error('host cancelled')), 1000);
  await assert.rejects(pending, /host cancelled/);
});

test('rejects oversized requests before starting a container', async () => {
  const bounded = handler({ maxInputBytes: 8 });
  await assert.rejects(bounded({ query: 'too large for limit' }), /byte limit/);
});

test('rejects mutable tags, unsafe module paths and invalid resource limits', () => {
  assert.throws(() => handler({ image: 'node:22-alpine' }), /pinned/);
  assert.throws(() => createContainerToolHandler({
    image: configImage, modulePath: '/etc/passwd', exportName: 'inspectSandbox'
  }), /inside/);
  assert.throws(() => handler({ memoryMb: 32 }), /limits/);
  assert.throws(() => handler({ modulePath: '/opt/vundeka/tools/../etc/passwd' }), /inside/);
});
