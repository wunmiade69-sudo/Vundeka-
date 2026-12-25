import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createAgentCapabilityBroker } from '../packages/agent/agent-capability-broker.js';
import { createAgentHost, signPrincipalToken } from '../packages/agent/authority.js';
import { createToolBindingRegistry } from '../packages/agent/bindings.js';

const issuer = 'https://identity.example';
const audience = 'vundeka-agent-api';
const now = Date.parse('2026-12-25T06:00:00.000Z');
const pair = generateKeyPairSync('ed25519');
const kid = createHash('sha256')
  .update(pair.publicKey.export({ type: 'spki', format: 'der' }))
  .digest('hex');
const trustedKeys = new Map([[kid, { issuer, publicKey: pair.publicKey }]]);
const token = signPrincipalToken({
  iss: issuer, sub: 'user-1', tenant: 'tenant-a', aud: audience,
  iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 300,
  jti: 'authority-broker-user-1', scopes: ['agent:run:catalog-agent']
}, pair.privateKey);

const principal = { subjectId: 'user-1', tenantId: 'tenant-a' };
const resource = { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' };
const agent = {
  name: 'CatalogAgent',
  model: 'catalogProfile',
  memory: 'turn',
  inputType: { kind: 'object', properties: { itemId: 'string' }, optionalProperties: [] },
  outputType: { kind: 'object', properties: { answer: 'string' }, optionalProperties: [] },
  tools: ['lookupCatalog'],
  capabilities: ['catalog.read'],
  limits: { maxSteps: 3, timeoutMs: 5000, maxOutputBytes: 8192 }
};
const tool = {
  name: 'lookupCatalog',
  params: ['itemId'],
  paramTypes: { itemId: 'string' },
  returnType: { kind: 'object', properties: { itemId: 'string' }, optionalProperties: [] },
  capability: 'catalog.read',
  effect: 'read',
  approval: 'none',
  host: 'catalog.lookup'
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

function harness(options = {}) {
  const state = {
    agentReads: 0,
    grantReads: 0,
    handlerCalls: 0,
    revoked: false,
    failAgentRead: 0,
    failGrantRead: 0,
    brokerConfig: null
  };
  const agentStore = {
    async get(agentId, suppliedPrincipal) {
      state.agentReads += 1;
      if (agentId !== 'catalog-agent' || suppliedPrincipal.subjectId !== principal.subjectId) return null;
      if (state.failAgentRead === state.agentReads) throw new Error('private agent store error');
      if (state.agentReads > 1 && state.brokerConfig !== null) return state.brokerConfig;
      return { agent, tools: [tool] };
    }
  };
  const grantStore = {
    async load() {
      state.grantReads += 1;
      if (state.failGrantRead === state.grantReads) throw new Error('private grant store error');
      if (state.revoked && state.grantReads > 2) return { hostGrants: [], principalGrants: [] };
      return grants;
    }
  };
  const broker = createAgentCapabilityBroker({ agentStore, grantStore }, [{
    name: 'catalog.read',
    handler: async input => {
      state.handlerCalls += 1;
      return { itemId: input.itemId };
    }
  }]);
  const hostHandler = options.hostHandlerFactory
    ? options.hostHandlerFactory(broker, state)
    : (input, context) => broker.dispatch('catalog.read', input, context);
  const bindingRegistry = createToolBindingRegistry([{
    binding: 'catalog.lookup',
    handler: hostHandler
  }]);
  const approvalStore = {
    async createPending() { throw new Error('read-only test should not request approval'); },
    async getPending() { return null; },
    async approvePending() { return { status: 'conflict' }; },
    async consumeApproved() { return null; }
  };
  const host = createAgentHost({
    trustedKeys,
    audience,
    now: () => now,
    agentStore,
    grantStore,
    approvalStore,
    modelAdapterResolver: async () => ({
      async next({ messages }) {
        return messages.length === 0
          ? { type: 'tool_call', toolName: 'lookupCatalog', arguments: { itemId: 'item-8' } }
          : { type: 'final', output: { answer: 'found' } };
      }
    }),
    resourceResolver: options.resourceResolver || (async () => resource),
    bindingRegistry
  });
  return {
    state,
    broker,
    run: () => host.runTurn({ token, agentId: 'catalog-agent', input: { itemId: 'item-8' } })
  };
}

test('allows a declared read capability only through a verified createAgentHost tool call', async () => {
  const { state, run } = harness();
  const result = await run();
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.output, { answer: 'found' });
  assert.equal(state.agentReads, 2); // initial trusted load + broker re-load
  assert.equal(state.grantReads, 3); // initial, runtime preflight, broker authorization
  assert.equal(state.handlerCalls, 1);
});

test('re-fetches current grants for every broker call and denies the second call after revocation', async () => {
  const { state, run } = harness({
    hostHandlerFactory: (broker, currentState) => async (input, context) => {
      const first = await broker.dispatch('catalog.read', input, context);
      currentState.revoked = true;
      let secondDenied = false;
      try {
        await broker.dispatch('catalog.read', input, context);
      } catch {
        secondDenied = true;
      }
      assert.equal(secondDenied, true);
      return first;
    }
  });
  const result = await run();
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.output, { answer: 'found' });
  assert.equal(state.agentReads, 3);
  assert.equal(state.grantReads, 4);
  assert.equal(state.handlerCalls, 1);
});

test('rejects a hand-constructed broker context without the verified host marker', async () => {
  const { broker, state } = harness();
  await assert.rejects(broker.dispatch('catalog.read', { itemId: 'item-8' }, {
    agentId: 'catalog-agent',
    agentName: 'CatalogAgent',
    toolName: 'lookupCatalog',
    principal,
    resource
  }), /capability_denied/);
  assert.equal(state.agentReads, 0);
  assert.equal(state.grantReads, 0);
  assert.equal(state.handlerCalls, 0);
});

test('fails closed when the broker reload cannot retrieve current agent declarations', async () => {
  const { state, run } = harness();
  state.failAgentRead = 2;
  const result = await run();
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'execution_error');
  assert.equal(state.handlerCalls, 0);
});

test('fails closed when the broker reload cannot retrieve current grants', async () => {
  const { state, run } = harness();
  state.failGrantRead = 3;
  const result = await run();
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'execution_error');
  assert.equal(state.handlerCalls, 0);
});

test('fails closed when the refreshed agent no longer declares the capability', async () => {
  const { state, run } = harness();
  state.brokerConfig = {
    agent: { ...agent, capabilities: [] },
    tools: [tool]
  };
  const result = await run();
  assert.equal(result.status, 'failed');
  assert.equal(state.handlerCalls, 0);
});

test('fails closed when the refreshed parent tool is write-capable', async () => {
  const { state, run } = harness();
  state.brokerConfig = {
    agent,
    tools: [{ ...tool, effect: 'write', approval: 'required' }]
  };
  const result = await run();
  assert.equal(result.status, 'failed');
  assert.equal(state.handlerCalls, 0);
});

test('rejects write-capable or approval-requiring broker registrations', () => {
  const stores = {
    agentStore: { async get() { return { agent, tools: [tool] }; } },
    grantStore: { async load() { return grants; } }
  };
  assert.throws(() => createAgentCapabilityBroker(stores, [{
    name: 'catalog.write', effect: 'write', handler: async () => ({})
  }]), /read-only/);
  assert.throws(() => createAgentCapabilityBroker(stores, [{
    name: 'catalog.write', approval: 'required', handler: async () => ({})
  }]), /read-only/);
});

test('rejects requests outside the trusted tenant/resource scope before host dispatch', async () => {
  const { state, run } = harness({
    resourceResolver: async () => ({ ...resource, tenantId: 'tenant-b' })
  });
  const result = await run();
  assert.equal(result.status, 'denied');
  assert.equal(result.reason, 'tenant_mismatch');
  assert.equal(state.handlerCalls, 0);
});
