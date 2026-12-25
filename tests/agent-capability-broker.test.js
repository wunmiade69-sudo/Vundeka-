import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostCapabilityBroker } from '../packages/agent/capability-broker.js';

const hostContext = {
  agentName: 'CatalogAgent',
  toolName: 'lookupCatalog',
  principal: { subjectId: 'user-1', tenantId: 'tenant-a' },
  resource: { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' }
};

test('dispatches a named host capability only after authorization', async () => {
  let authorized = 0;
  let invoked = 0;
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    authorize: async request => {
      authorized += 1;
      assert.equal(request.capability, 'catalog.read');
      assert.equal(request.principal.tenantId, 'tenant-a');
      assert.equal(request.resource.id, 'catalog-1');
      assert.deepEqual(request.input, { id: 'item-7' });
      return true;
    },
    handler: async (input, context) => {
      invoked += 1;
      assert.equal(context.toolName, 'lookupCatalog');
      return { item: input.id, tenant: context.principal.tenantId };
    }
  }]);
  const result = await broker.dispatch('catalog.read', { id: 'item-7' }, hostContext);
  assert.deepEqual(result, { item: 'item-7', tenant: 'tenant-a' });
  assert.equal(authorized, 1);
  assert.equal(invoked, 1);
});

test('denies a capability when authorization rejects or throws', async () => {
  let invoked = 0;
  const broker = createHostCapabilityBroker([
    { name: 'catalog.read', authorize: async () => false, handler: async () => { invoked += 1; } },
    { name: 'catalog.export', authorize: async () => { throw new Error('private detail'); }, handler: async () => { invoked += 1; } }
  ]);
  await assert.rejects(broker.dispatch('catalog.read', {}, hostContext), /capability_denied/);
  await assert.rejects(broker.dispatch('catalog.export', {}, hostContext), /capability_denied/);
  assert.equal(invoked, 0);
});

test('revalidates authorization for every capability call', async () => {
  let checks = 0;
  let invoked = 0;
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    authorize: async () => { checks += 1; return checks === 1; },
    handler: async () => { invoked += 1; return { ok: true }; }
  }]);
  assert.deepEqual(await broker.dispatch('catalog.read', {}, hostContext), { ok: true });
  await assert.rejects(broker.dispatch('catalog.read', {}, hostContext), /capability_denied/);
  assert.equal(checks, 2);
  assert.equal(invoked, 1);
});

test('does not register or dispatch unlisted host operations', async () => {
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read', authorize: async () => true, handler: async () => ({ ok: true })
  }]);
  assert.deepEqual(broker.list(), ['catalog.read']);
  assert.equal(broker.has('catalog.write'), false);
  await assert.rejects(broker.dispatch('catalog.write', {}, hostContext), /capability_not_registered/);
});

test('rejects malformed, duplicate or dangerously broad capability names', () => {
  const entry = { authorize: async () => true, handler: async () => ({}) };
  for (const name of ['*', 'catalog.*', 'catalog', 'Catalog.read', 'catalog..read', 'catalog.read?']) {
    assert.throws(() => createHostCapabilityBroker([{ ...entry, name }]), /valid name/);
  }
  assert.throws(() => createHostCapabilityBroker([
    { ...entry, name: 'catalog.read' },
    { ...entry, name: 'catalog.read' }
  ]), /Duplicate/);
});

test('enforces input and output byte limits and accepts only JSON data', async () => {
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    maxInputBytes: 16,
    maxOutputBytes: 8,
    authorize: async () => true,
    handler: async input => input
  }]);
  await assert.rejects(broker.dispatch('catalog.read', { id: 'too-long' }, hostContext), /capability_request_invalid/);
  await assert.rejects(broker.dispatch('catalog.read', { id: 'x' }, hostContext), /capability_output_invalid/);
  const cyclic = {};
  cyclic.self = cyclic;
  await assert.rejects(broker.dispatch('catalog.read', cyclic, hostContext), /capability_request_invalid/);
});

test('fails closed when the broker is saturated or the request is cancelled', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    authorize: async () => true,
    handler: async () => { await pending; return { ok: true }; }
  }], { maxConcurrentCalls: 1 });
  const active = broker.dispatch('catalog.read', {}, hostContext);
  await assert.rejects(broker.dispatch('catalog.read', {}, hostContext), /capability_broker_busy/);
  release();
  await active;

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(broker.dispatch('catalog.read', {}, { ...hostContext, signal: controller.signal }), /capability_cancelled/);
});
