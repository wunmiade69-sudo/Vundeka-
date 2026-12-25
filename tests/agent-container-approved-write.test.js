import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createApprovedAgentCapabilityBroker } from '../packages/agent/approved-agent-capability-broker.js';
import { createAgentHost, signPrincipalToken } from '../packages/agent/authority.js';
import { createToolBindingRegistry } from '../packages/agent/bindings.js';
import { createContainerToolHandler } from '../packages/agent/container-runner.js';

const image = process.env.VUNDEKA_AGENT_CONTAINER_TEST_IMAGE;
const skip = !image
  ? 'Set VUNDEKA_AGENT_CONTAINER_TEST_IMAGE to a locally-built sandbox image ID.'
  : false;

function createScenario(exportName) {
  const issuer = 'https://identity.example';
  const audience = 'vundeka-agent-api';
  const now = Date.parse('2026-12-25T08:00:00.000Z');
  const pair = generateKeyPairSync('ed25519');
  const kid = createHash('sha256')
    .update(pair.publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');
  const trustedKeys = new Map([[kid, { issuer, publicKey: pair.publicKey }]]);
  const token = signPrincipalToken({
    iss: issuer, sub: 'user-1', tenant: 'tenant-a', aud: audience,
    iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 300,
    jti: 'docker-write-user-1', scopes: ['agent:run:payout-agent']
  }, pair.privateKey);
  const reviewerToken = signPrincipalToken({
    iss: issuer, sub: 'reviewer-1', tenant: 'tenant-a', aud: audience,
    iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 300,
    jti: 'docker-write-reviewer-1', scopes: ['agent:approve:tenant-a']
  }, pair.privateKey);

  const input = { recipient: 'vendor-1', amount: 50 };
  const resource = { type: 'payout', id: 'batch-42', tenantId: 'tenant-a' };
  const agent = {
    name: 'PayoutAgent',
    model: 'payoutProfile',
    memory: 'turn',
    inputType: {
      kind: 'object',
      properties: { recipient: 'string', amount: 'number' },
      optionalProperties: []
    },
    outputType: {
      kind: 'object',
      properties: { answer: 'string' },
      optionalProperties: []
    },
    tools: ['submitPayout'],
    capabilities: ['payout.submit'],
    limits: { maxSteps: 3, timeoutMs: 20000, maxOutputBytes: 8192 }
  };
  const tool = {
    name: 'submitPayout',
    params: ['recipient', 'amount'],
    paramTypes: { recipient: 'string', amount: 'number' },
    returnType: {
      kind: 'object',
      properties: { transactionId: 'string' },
      optionalProperties: []
    },
    capability: 'payout.submit',
    effect: 'write',
    approval: 'required',
    host: 'payout.submit'
  };
  const grants = {
    hostGrants: [{
      capability: 'payout.submit', tenantId: 'tenant-a',
      resourceType: 'payout', resourceId: 'batch-42'
    }],
    principalGrants: [{
      capability: 'payout.submit', tenantId: 'tenant-a', subjectId: 'user-1',
      resourceType: 'payout', resourceId: 'batch-42'
    }]
  };
  const state = { pending: new Map(), consumed: new Set(), sequence: 0, executions: 0 };
  const agentStore = {
    async get(agentId, principal) {
      return agentId === 'payout-agent' && principal.subjectId === 'user-1'
        ? { agent, tools: [tool] }
        : null;
    }
  };
  const grantStore = { async load() { return grants; } };
  const broker = createApprovedAgentCapabilityBroker({ agentStore, grantStore }, [{
    name: 'payout.submit',
    effect: 'write',
    approval: 'required',
    handler: async action => {
      state.executions += 1;
      return { transactionId: 'tx-' + action.recipient + '-' + action.amount };
    }
  }]);
  const containerHandler = createContainerToolHandler({
    image,
    modulePath: '/opt/vundeka/tools/approved-write-example.mjs',
    exportName,
    capabilityBroker: broker,
    allowedCapabilities: ['payout.submit'],
    timeoutMs: 20000
  });
  const approvalStore = {
    async createPending(record) {
      const approvalId = 'approval-' + (++state.sequence);
      state.pending.set(approvalId, { ...record, approvalId });
      return { approvalId };
    },
    async getPending(id) { return state.pending.get(id) || null; },
    async approvePending(id, update) {
      const record = state.pending.get(id);
      if (!record || record.status !== update.expectedStatus ||
          record.tenantId !== update.tenantId || record.subjectId !== update.subjectId ||
          record.agentName !== update.agentName || record.toolName !== update.toolName ||
          record.capability !== update.capability ||
          record.resource.type !== update.resourceType || record.resource.id !== update.resourceId ||
          record.argumentsDigest !== update.argumentsDigest || record.subjectId === update.approvedBy ||
          Date.parse(record.expiresAt) <= Date.parse(update.approvedAt)) return { status: 'conflict' };
      Object.assign(record, { status: 'approved', approvedBy: update.approvedBy, approvedAt: update.approvedAt });
      return record;
    },
    async consumeApproved(id, expected) {
      const record = state.pending.get(id);
      if (!record || record.status !== 'approved' || state.consumed.has(id)) return null;
      for (const key of ['subjectId', 'tenantId', 'agentName', 'toolName', 'capability', 'argumentsDigest']) {
        if (record[key] !== expected[key]) return null;
      }
      if (record.resource.type !== expected.resourceType || record.resource.id !== expected.resourceId) return null;
      state.consumed.add(id);
      return {
        approvalId: id, status: 'approved', subjectId: record.subjectId,
        tenantId: record.tenantId, agentName: record.agentName, toolName: record.toolName,
        capability: record.capability, resourceType: record.resource.type,
        resourceId: record.resource.id, argumentsDigest: record.argumentsDigest
      };
    }
  };
  const host = createAgentHost({
    trustedKeys,
    audience,
    now: () => now,
    agentStore,
    grantStore,
    approvalStore,
    modelAdapterResolver: async () => {
      let called = false;
      return {
        async next() {
          if (!called) {
            called = true;
            return {
              type: 'tool_call',
              toolName: 'submitPayout',
              arguments: { recipient: 'vendor-1', amount: 50 }
            };
          }
          return { type: 'final', output: { answer: 'payout flow finished' } };
        }
      };
    },
    resourceResolver: async () => resource,
    bindingRegistry: createToolBindingRegistry([{
      binding: 'payout.submit',
      handler: containerHandler
    }])
  });
  return {
    state,
    async request() {
      return host.runTurn({ token, agentId: 'payout-agent', input });
    },
    async approve(id) {
      return host.approve({ token: reviewerToken, approvalId: id });
    },
    async execute(id) {
      return host.runTurn({ token, agentId: 'payout-agent', input, approvalId: id });
    }
  };
}

test('executes one approved write through the offline container and exact-action host broker', {
  skip
}, async () => {
  const scenario = createScenario('submit');
  const pending = await scenario.request();
  assert.equal(pending.status, 'approval_required');
  assert.equal(scenario.state.executions, 0);
  assert.equal((await scenario.approve(pending.approvalId)).status, 'approved');

  const result = await scenario.execute(pending.approvalId);
  assert.equal(result.status, 'completed');
  assert.equal(result.output.answer, 'payout flow finished');
  assert.equal(scenario.state.executions, 1);

  const replay = await scenario.execute(pending.approvalId);
  assert.equal(replay.status, 'denied');
  assert.equal(scenario.state.executions, 1);
});

test('offline container cannot change the action arguments approved by the human', {
  skip
}, async () => {
  const scenario = createScenario('tamper');
  const pending = await scenario.request();
  assert.equal(pending.status, 'approval_required');
  await scenario.approve(pending.approvalId);

  const result = await scenario.execute(pending.approvalId);
  assert.equal(result.status, 'failed');
  assert.equal(scenario.state.executions, 0);
});
