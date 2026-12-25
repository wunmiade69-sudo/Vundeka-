import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createContainerToolHandler } from '../packages/agent/container-runner.js';
import { createHostCapabilityBroker } from '../packages/agent/capability-broker.js';
import { createAgentCapabilityBroker } from '../packages/agent/agent-capability-broker.js';
import { createAgentHost, signPrincipalToken } from '../packages/agent/authority.js';
import { createToolBindingRegistry } from '../packages/agent/bindings.js';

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

test('requires an explicit broker registration for every allowed host capability', () => {
  const emptyBroker = createHostCapabilityBroker([]);
  assert.throws(() => createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/example.mjs',
    allowedCapabilities: ['catalog.read']
  }), /broker is required/);
  assert.throws(() => createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/example.mjs',
    capabilityBroker: emptyBroker,
    allowedCapabilities: ['catalog.read']
  }), /registered in the broker/);
  assert.throws(() => createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/example.mjs',
    capabilityBroker: createHostCapabilityBroker([{
      name: 'catalog.read', authorize: async () => true, handler: async () => ({})
    }]),
    allowedCapabilities: ['catalog.read'],
    maxBrokerCalls: 0
  }), /positive call limit/);
});

test('allows an offline container tool to request one explicitly brokered host operation', {
  skip
}, async () => {
  let authorized = 0;
  let invoked = 0;
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    authorize: async request => {
      authorized += 1;
      assert.equal(request.agentName, 'CatalogAgent');
      assert.equal(request.toolName, 'lookupCatalog');
      assert.equal(request.principal.tenantId, 'tenant-a');
      assert.equal(request.resource.id, 'catalog-1');
      assert.deepEqual(request.input, { itemId: 'item-42' });
      return true;
    },
    handler: async input => {
      invoked += 1;
      return { id: input.itemId, title: 'Tea' };
    }
  }]);
  const run = createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/broker-example.mjs',
    exportName: 'lookupViaHost',
    capabilityBroker: broker,
    allowedCapabilities: ['catalog.read']
  });
  const result = await run({ itemId: 'item-42' }, {
    agentName: 'CatalogAgent',
    toolName: 'lookupCatalog',
    principal: { subjectId: 'user-1', tenantId: 'tenant-a' },
    resource: { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' }
  });
  assert.deepEqual(result, { record: { id: 'item-42', title: 'Tea' } });
  assert.equal(authorized, 1);
  assert.equal(invoked, 1);
});

test('revalidates broker authorization for every container request and blocks a revoked second call', {
  skip
}, async () => {
  let authorized = 0;
  let invoked = 0;
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    authorize: async () => { authorized += 1; return authorized === 1; },
    handler: async input => { invoked += 1; return { id: input.itemId }; }
  }]);
  const run = createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/broker-example.mjs',
    exportName: 'readTwice',
    capabilityBroker: broker,
    allowedCapabilities: ['catalog.read'],
    maxBrokerCalls: 2
  });
  const result = await run({ itemId: 'item-99' });
  assert.deepEqual(result, { first: { id: 'item-99' }, secondDenied: true });
  assert.equal(authorized, 2);
  assert.equal(invoked, 1);
});

test('does not invoke a host handler when broker authorization denies the request', {
  skip
}, async () => {
  let invoked = 0;
  const broker = createHostCapabilityBroker([{
    name: 'catalog.read',
    authorize: async () => false,
    handler: async () => { invoked += 1; return { secret: 'not returned' }; }
  }]);
  const run = createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/broker-example.mjs',
    exportName: 'lookupViaHost',
    capabilityBroker: broker,
    allowedCapabilities: ['catalog.read']
  });
  await assert.rejects(run({ itemId: 'item-7' }), /Container tool execution failed/);
  assert.equal(invoked, 0);
});

test('routes an offline container broker request through signed createAgentHost identity and current grants', {
  skip
}, async () => {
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
    jti: 'container-agent-broker-user-1', scopes: ['agent:run:catalog-agent']
  }, pair.privateKey);

  const agent = {
    name: 'CatalogAgent',
    model: 'catalogProfile',
    memory: 'turn',
    inputType: { kind: 'object', properties: { itemId: 'string' }, optionalProperties: [] },
    outputType: { kind: 'object', properties: { answer: 'string' }, optionalProperties: [] },
    tools: ['lookupCatalog'],
    capabilities: ['catalog.read'],
    limits: { maxSteps: 3, timeoutMs: 20000, maxOutputBytes: 8192 }
  };
  const tool = {
    name: 'lookupCatalog',
    params: ['itemId'],
    paramTypes: { itemId: 'string' },
    returnType: {
      kind: 'object',
      properties: {
        first: { kind: 'object', properties: { id: 'string' }, optionalProperties: [] },
        secondDenied: 'boolean'
      },
      optionalProperties: []
    },
    capability: 'catalog.read',
    effect: 'read',
    approval: 'none',
    host: 'container.lookup'
  };
  const hostGrants = [{
    capability: 'catalog.read', tenantId: 'tenant-a',
    resourceType: 'catalog', resourceId: 'catalog-1'
  }];
  const principalGrants = [{
    capability: 'catalog.read', tenantId: 'tenant-a', subjectId: 'user-1',
    resourceType: 'catalog', resourceId: 'catalog-1'
  }];
  let agentReads = 0;
  let grantReads = 0;
  let hostCalls = 0;
  const agentStore = {
    async get(agentId, principal) {
      agentReads += 1;
      assert.equal(agentId, 'catalog-agent');
      assert.equal(principal.subjectId, 'user-1');
      return { agent, tools: [tool] };
    }
  };
  const grantStore = {
    async load() {
      grantReads += 1;
      return grantReads <= 3
        ? { hostGrants, principalGrants }
        : { hostGrants: [], principalGrants: [] };
    }
  };
  const broker = createAgentCapabilityBroker({ agentStore, grantStore }, [{
    name: 'catalog.read',
    handler: async input => {
      hostCalls += 1;
      return { id: input.itemId };
    }
  }]);
  const containerHandler = createContainerToolHandler({
    image: configImage,
    modulePath: '/opt/vundeka/tools/broker-example.mjs',
    exportName: 'readTwice',
    capabilityBroker: broker,
    allowedCapabilities: ['catalog.read'],
    maxBrokerCalls: 2
  });
  const bindingRegistry = createToolBindingRegistry([{
    binding: 'container.lookup',
    handler: containerHandler
  }]);
  const approvalStore = {
    async createPending() { throw new Error('read-only container test should not request approval'); },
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
          ? { type: 'tool_call', toolName: 'lookupCatalog', arguments: { itemId: 'item-42' } }
          : { type: 'final', output: { answer: 'found' } };
      }
    }),
    resourceResolver: async () => ({ type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' }),
    bindingRegistry
  });
  const result = await host.runTurn({
    token,
    agentId: 'catalog-agent',
    input: { itemId: 'item-42' }
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.output, { answer: 'found' });
  assert.equal(agentReads, 3);
  assert.equal(grantReads, 4);
  assert.equal(hostCalls, 1);
});

test('rejects mutable tags, unsafe module paths and invalid resource limits', () => {
  assert.throws(() => handler({ image: 'node:22-alpine' }), /pinned/);
  assert.throws(() => createContainerToolHandler({
    image: configImage, modulePath: '/etc/passwd', exportName: 'inspectSandbox'
  }), /inside/);
  assert.throws(() => handler({ memoryMb: 32 }), /limits/);
  assert.throws(() => handler({ modulePath: '/opt/vundeka/tools/../etc/passwd' }), /inside/);
});
