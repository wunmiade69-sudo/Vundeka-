import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createProcessToolHandler } from '../packages/agent/process-runner.js';

const fixture = fileURLToPath(new URL('./fixtures/agent-process-handler.js', import.meta.url));

test('runs a trusted tool export in a child process and returns JSON data', async () => {
  const handler = createProcessToolHandler({ module: fixture, exportName: 'echo' });
  const result = await handler({ value: 'tea' });
  assert.equal(result.value, 'tea');
  assert.match(result.processId, /^\d+$/);
  assert.notEqual(result.processId, String(process.pid));
});

test('kills a child process when its execution deadline expires', async () => {
  const handler = createProcessToolHandler({ module: fixture, exportName: 'wait', timeoutMs: 1000 });
  await assert.rejects(handler({ delayMs: 5000 }), /timed out/);
});

test('kills a child process when the host aborts execution', async () => {
  const controller = new AbortController();
  const handler = createProcessToolHandler({ module: fixture, exportName: 'wait', timeoutMs: 5000 });
  const pending = handler({ delayMs: 1000 }, { signal: controller.signal });
  controller.abort(new Error('host cancelled'));
  await assert.rejects(pending, /host cancelled/);
});

test('rejects invalid limits, relative paths and invalid environment entries', () => {
  assert.throws(() => createProcessToolHandler({ module: './handler.js' }), /absolute/);
  assert.throws(() => createProcessToolHandler({ module: fixture, timeoutMs: 0 }), /limits/);
  assert.throws(() => createProcessToolHandler({ module: fixture, env: { API_KEY: 42 } }), /environment/);
});

test('rejects oversized child output before sending it over IPC', async () => {
  const handler = createProcessToolHandler({ module: fixture, exportName: 'largeOutput', maxOutputBytes: 16 });
  await assert.rejects(handler({ size: 100 }), /execution failed/);
});

test('rejects oversized input before spawning a child', async () => {
  const handler = createProcessToolHandler({ module: fixture, maxInputBytes: 8 });
  await assert.rejects(handler({ value: 'this is too long' }), /byte limit/);
});
