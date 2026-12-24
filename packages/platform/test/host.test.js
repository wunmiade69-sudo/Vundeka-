import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlatformHost, PLATFORM_TARGETS } from '../index.js';

test('exposes only explicitly granted capabilities on mobile and desktop targets', async () => {
  let invoked = 0;
  const host = createPlatformHost({
    target: 'android',
    capabilities: ['device.camera'],
    adapters: {
      'device.camera': async input => {
        invoked += 1;
        return { captured: true, quality: input.quality };
      }
    }
  });
  assert.equal(host.target, 'android');
  assert.deepEqual(host.capabilities, ['device.camera']);
  assert.equal(host.hasCapability('device.camera'), true);
  assert.equal(host.hasCapability('device.location'), false);
  const cameraResult = await host.invoke('device.camera', { quality: 'high' });
  assert.equal(cameraResult.captured, true);
  assert.equal(cameraResult.quality, 'high');
  assert.equal(Object.getPrototypeOf(cameraResult), null);
  assert.equal(invoked, 1);
  await assert.rejects(() => host.invoke('device.location'), /not granted/);
});

test('fails closed for missing adapters, duplicate grants and invalid targets', async () => {
  const unbound = createPlatformHost({ target: 'android', capabilities: ['device.camera'] });
  assert.equal(unbound.hasCapability('device.camera'), false);
  await assert.rejects(() => unbound.invoke('device.camera'), /No trusted host adapter/);
  assert.throws(() => createPlatformHost({
    target: 'android',
    capabilities: ['device.camera', 'device.camera']
  }), /unique/);
  assert.throws(() => createPlatformHost({ target: 'freeform' }), /Unsupported/);
  assert.throws(() => createPlatformHost({
    target: 'ios',
    capabilities: [],
    adapters: { 'device.camera': async () => null }
  }), /without an explicit capability grant/);
  assert.ok(PLATFORM_TARGETS.includes('android'));
  assert.ok(PLATFORM_TARGETS.includes('macos'));
});

test('rejects accessors, sparse arrays, cycles and unsafe object property names', async () => {
  const host = createPlatformHost({
    target: 'ios',
    capabilities: ['storage.secure.read'],
    adapters: { 'storage.secure.read': async input => input }
  });
  let invoked = false;
  const accessor = {};
  Object.defineProperty(accessor, 'secret', {
    enumerable: true,
    get() { invoked = true; return 'not safe'; }
  });
  await assert.rejects(() => host.invoke('storage.secure.read', accessor), /own data properties/);
  assert.equal(invoked, false);
  await assert.rejects(() => host.invoke('storage.secure.read', new Array(1)), /dense data arrays/);
  const cycle = {}; cycle.self = cycle;
  await assert.rejects(() => host.invoke('storage.secure.read', cycle), /cycles/);
  const unsafe = JSON.parse('{"__proto__":{"polluted":true}}');
  await assert.rejects(() => host.invoke('storage.secure.read', unsafe), /unsafe property/);
});

test('enforces payload budgets and forwards cooperative cancellation', async () => {
  const host = createPlatformHost({
    target: 'windows',
    capabilities: ['file.dialog'],
    maxPayloadBytes: 32,
    adapters: {
      'file.dialog': async (_input, context) => {
        assert.ok(context.signal);
        return { ok: true };
      }
    }
  });
  await assert.rejects(() => host.invoke('file.dialog', { content: 'x'.repeat(100) }), /byte limit/);
  const controller = new AbortController();
  controller.abort(new Error('cancelled by host'));
  await assert.rejects(() => host.invoke('file.dialog', {}, { signal: controller.signal }), /cancelled by host/);
});
