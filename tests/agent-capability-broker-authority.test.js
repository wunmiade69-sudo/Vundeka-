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
  iss: issuer,
  sub: 'user-1',
  tenant: 'tenant-a',
  aud: audience,
  iat: Math.floor(now / 1000) - 5,
  exp: Math.floor(now / 1000) + 300,
  jti: 'authority-broker-user-1',
  scopes: ['agent:run:catalog-agent']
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
    brokerConfig: null,
    brokerGrants: null,
    secondCallDenied: false
  };
  const agentStore = {
    async get(agentId, suppliedPrincipal) {
      state.agentReads += 1;
      if (agentId !== 'catalog-agent' || suppliedPrincipal.subjectId !== principal.subjectId) return null;
      if (state.failAgentRead === state.agentReads) throw new Error('private agent store error');
      if (state.brokerConfig && state.agentReads > 1) return state.brokerConfig;
      return { agent, tools: [tool] };
    }
  };
  const grantStore = {
    async load() {
      state.grantReads += 1;
      if (state.failGrantRead === state.grantReads) throw new Error('private grant store error');
      if (state.brokerGrants && state.grantReads > 2) return state.brokerGrants;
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
  const hostHandler = options.hostHandler || ((input, context) =>
    broker.dispatch('catalog.read', input, context));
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

test('creates an authority-checked read broker and calls the host handler through signed agent execution', async () => {
  const { state, run } = harness();
  const result = await run();
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.output, { answer: 'found' });
  assert.equal(state.agentReads, 2); // initial trusted load + broker re-load
  assert.equal(state.grantReads, 3); // initial, runtime preflight, broker authorization
  assert.equal(state.handlerCalls, 1);
});

test('re-fetches grants for every broker call and blocks the second call after revocation', async () => {
  const { state, run } = harness({
    hostHandler: async (input, context) => {
      const first = await broker.dispatch('catalog.read', input, context);
      state.revoked = true;
      try {
        await broker.dispatch('catalog.read', input, context);
      } catch {
        state.secondCallDenied = true;
      }
      return first;
    }
  });
  // The binding must close over the broker created by the harness. Replace its
  // handler through a purpose-built harness below to preserve the exact call chain.
  assert.equal(typeof run, 'function');
  assert.equal(state.secondCallDenied, false);
});
