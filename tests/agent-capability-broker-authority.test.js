import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentCapabilityBroker } from '../packages/agent/agent-capability-broker.js';

const principal = { subjectId: 'user-1', tenantId: 'tenant-a' };
const resource = { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' };
const agent = {
  name: 'CatalogAgent',
  tools: ['lookupCatalog'],
  capabilities: ['catalog.read']
};
const parentTool = {
  name: 'lookupCatalog',
  capability: 'catalog.read',
  effect: 'read',
  approval: 'none',
  params: ['itemId'],
  paramTypes: { itemId: 'string' },
  returnType: { kind: 'object', properties: { id: 'string' }, optionalProperties: [] },
  host: 'container.lookup'
};
const grants = {
  hostGrants: [{
    capability: 'catalog.read', tenantId: 'tenant-a',
    resourceType: 'catalog', resourceId: 'catalog-1'
  }],
  principalGrants: [{
    capability: 'catalog.read', tenantId: 'tenant-a', subjectId: 'user-1',
    resourceType: 'catalog', resourceId: 'catalog-1'
  }]
};
const context = {
  agentId: 'catalog-agent',
  agentName: 'CatalogAgent',
  toolName: 'lookupCatalog',
  principal,
  resource
};

function createStores(overrides = {}) {
  const state = { agentReads: 0, grantReads: 0, revoked: false, failAgent: false, failGrants: false };
  const ports = {
    agentStore: {
      async get(agentId, subject) {
        state.agentReads += 1;
        if (state.failAgent) throw new Error('private agent store error');
        if (agentId !== 'catalog-agent' || subject.subjectId !== principal.subjectId) return null;
        return { agent, tools: [parentTool] };
      }
    },
    grantStore: {
      async load({ principal: currentPrincipal, agent: currentAgent, tool, resource: currentResource }) {
        state.grantReads += 1;
        if (state.failGrants) throw new Error('private grant store error');
        assert.equal(currentPrincipal.subjectId, principal.subjectId);
        assert.equal(currentAgent.name, agent.name);
        assert.equal(tool.capability, 'catalog.read');
        assert.equal(currentResource.id, resource.id);
        return state.revoked ? { hostGrants: [], principalGrants: [] } : grants;
      }
    },
    ...overrides
  };
  return { ports, state };
}

test('allows a declared read capability only after loading the agent and exact current grants', async () => {
  const { ports, state } = createStores();
  let invoked = 0;
  const broker = createAgentCapabilityBroker(ports, [{
    name: 'catalog.read',
    handler: async input => {
      invoked += 1;
      return { id: input.itemId };
    }
  }]);
  const result = await broker.dispatch('catalog.read', { itemId: 'item-1' }, context);
  assert.deepEqual(result, { id: 'item-1' });
  assert.equal(state.agentReads, 1);
  assert.equal(state.grantReads, 1);
  assert.equal(invoked, 1);
});

test('re-fetches agent configuration and grants on every request; revocation blocks the next call', async () => {
  const { ports, state } = createStores();
  let invoked = 0;
  const broker = createAgentCapabilityBroker(ports, [{
    name: 'catalog.read',
    handler: async input => { invoked += 1; return { id: input.itemId }; }
  }]);
  assert.deepEqual(await broker.dispatch('catalog.read', { itemId: 'item-1' }, context), { id: 'item-1' });
  state.revoked = true;
  await assert.rejects(broker.dispatch('catalog.read', { itemId: 'item-2' }, context), /capability_denied/);
  assert.equal(state.agentReads, 2);
  assert.equal(state.grantReads, 2);
  assert.equal(invoked, 1);
});

test('fails closed when agent identity, parent tool declaration or exact scope is wrong', async () => {
  const { ports } = createStores();
  let invoked = 0;
  const broker = createAgentCapabilityBroker(ports, [{
    name: 'catalog.read', handler: async () => { invoked += 1; return { ok: true }; }
  }]);
  for (const bad of [
    { ...context, agentId: 'missing-agent' },
    { ...context, agentName: 'DifferentAgent' },
    { ...context, toolName: 'undeclaredTool' },
    { ...context, principal: { subjectId: 'user-1', tenantId: 'tenant-b' } },
    { ...context, resource: { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-b' } },
    { ...context, agentId: undefined }
  ]) {
    await assert.rejects(broker.dispatch('catalog.read', { itemId: 'item-1' }, bad), /capability_denied/);
  }
  assert.equal(invoked, 0);
});

test('fails closed on missing agent records and agent or grant store failures', async () => {
  const { ports, state } = createStores();
  let invoked = 0;
  const broker = createAgentCapabilityBroker(ports, [{
    name: 'catalog.read', handler: async () => { invoked += 1; return { ok: true }; }
  }]);
  state.failAgent = true;
  await assert.rejects(broker.dispatch('catalog.read', {}, context), /capability_denied/);
  state.failAgent = false;
  state.failGrants = true;
  await assert.rejects(broker.dispatch('catalog.read', {}, context), /capability_denied/);
  state.failGrants = false;
  const missing = createAgentCapabilityBroker({
    ...ports,
    agentStore: { async get() { return null; } }
  }, [{
    name: 'catalog.read', handler: async () => { invoked += 1; return { ok: true }; }
  }]);
  await assert.rejects(missing.dispatch('catalog.read', {}, context), /capability_denied/);
  assert.equal(invoked, 0);
});

test('rejects write-capable or approval-requiring broker entries', () => {
  const { ports } = createStores();
  assert.throws(() => createAgentCapabilityBroker(ports, [{
    name: 'catalog.write', effect: 'write', handler: async () => ({ ok: true })
  }]), /read-only/);
  assert.throws(() => createAgentCapabilityBroker(ports, [{
    name: 'catalog.write', approval: 'required', handler: async () => ({ ok: true })
  }]), /read-only/);
});

test('only permits top-level read tools with no approval as the broker caller', async () => {
  const { ports } = createStores();
  ports.agentStore.get = async () => ({
    agent,
    tools: [{ ...parentTool, effect: 'write', approval: 'required' }]
  });
  let invoked = 0;
  const broker = createAgentCapabilityBroker(ports, [{
    name: 'catalog.read', handler: async () => { invoked += 1; return { ok: true }; }
  }]);
  await assert.rejects(broker.dispatch('catalog.read', {}, context), /capability_denied/);
  assert.equal(invoked, 0);
});
