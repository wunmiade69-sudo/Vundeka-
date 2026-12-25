import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createAgentHost, signPrincipalToken, verifyPrincipalToken } from '../packages/agent/authority.js';
import { createToolBindingRegistry } from '../packages/agent/bindings.js';

const now = Date.parse('2026-12-24T12:00:00.000Z');
const issuer = 'https://identity.example';
const audience = 'vundeka-agent-api';
const pair = generateKeyPairSync('ed25519');
const kid = createHash('sha256').update(pair.publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
const trustedKeys = new Map([[kid, { issuer, publicKey: pair.publicKey }]]);
const token = (sub, scopes) => signPrincipalToken({
  iss: issuer, sub, tenant: 'tenant-a', aud: audience,
  iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 300,
  jti: 'token-' + sub, scopes
}, pair.privateKey);

const agent = {
  name: 'CatalogAgent', model: 'catalogProfile', memory: 'turn',
  inputType: { kind: 'object', properties: { query: 'string' }, optionalProperties: [] },
  outputType: { kind: 'object', properties: { answer: 'string' }, optionalProperties: [] },
  tools: ['updateCatalog'], capabilities: ['catalog.write'],
  limits: { maxSteps: 4, timeoutMs: 5000, maxOutputBytes: 8192 }
};
const tool = {
  name: 'updateCatalog', params: ['query'], paramTypes: { query: 'string' },
  returnType: { kind: 'object', properties: { updated: 'boolean' }, optionalProperties: [] },
  capability: 'catalog.write', effect: 'write', approval: 'required', host: 'catalog.update'
};
const resource = { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' };

function setup() {
  const state = { pending: new Map(), consumed: new Set(), invoked: 0, sequence: 0, beforeApprove: null, grantsRevoked: false, grantLoads: 0, revokeOnGrantLoad: null };
  const approvalStore = {
    async createPending(record) {
      const approvalId = 'approval-' + (++state.sequence);
      state.pending.set(approvalId, { ...record, approvalId });
      return { approvalId };
    },
    async getPending(id) { return state.pending.get(id) || null; },
    async approvePending(id, update) {
      const record = state.pending.get(id);
      state.beforeApprove?.(record, update);
      if (!record || record.status !== update.expectedStatus ||
          record.tenantId !== update.tenantId || record.subjectId !== update.subjectId ||
          record.agentName !== update.agentName || record.toolName !== update.toolName ||
          record.capability !== update.capability || record.resource.type !== update.resourceType ||
          record.resource.id !== update.resourceId || record.argumentsDigest !== update.argumentsDigest ||
          record.subjectId === update.approvedBy || Date.parse(record.expiresAt) <= Date.parse(update.approvedAt)) {
        return { status: 'conflict' };
      }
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
    trustedKeys, audience, now: () => now,
    agentStore: { async get(id) { return id === 'catalog-agent' ? { agent, tools: [tool] } : null; } },
    grantStore: { async load({ principal }) {
      state.grantLoads += 1;
      if (state.grantsRevoked ||
          (state.revokeOnGrantLoad !== null && state.grantLoads >= state.revokeOnGrantLoad)) {
        return { hostGrants: [], principalGrants: [] };
      }
      return {
        hostGrants: [{ capability: 'catalog.write', tenantId: 'tenant-a', resourceType: 'catalog', resourceId: 'catalog-1' }],
        principalGrants: [{ capability: 'catalog.write', tenantId: 'tenant-a', subjectId: principal.subjectId, resourceType: 'catalog', resourceId: 'catalog-1' }]
      };
    } },
    approvalStore,
    modelAdapterResolver: async () => ({
      async next({ messages }) {
        return messages.length === 0
          ? { type: 'tool_call', toolName: 'updateCatalog', arguments: { query: 'tea' } }
          : { type: 'final', output: { answer: 'updated' } };
      }
    }),
    resourceResolver: async () => resource,
    bindingRegistry: createToolBindingRegistry([{
      binding: 'catalog.update',
      handler: async () => { state.invoked += 1; return { updated: true }; }
    }])
  });
  return { host, state };
}

test('verifies short-lived Ed25519 identity tokens against a pinned issuer and audience', () => {
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const claims = verifyPrincipalToken(userToken, { trustedKeys, audience, now });
  assert.equal(claims.subjectId, 'user-1');
  assert.equal(claims.tenantId, 'tenant-a');
  assert.equal(verifyPrincipalToken(userToken, { trustedKeys, audience: 'wrong-audience', now }), null);
  assert.equal(verifyPrincipalToken(userToken + 'x', { trustedKeys, audience, now }), null);
});

test('rejects unsigned identities and client-injected agent scope', async () => {
  const { host } = setup();
  assert.equal((await host.runTurn({ token: 'forged', agentId: 'catalog-agent', input: { query: 'tea' } })).reason, 'unauthenticated');
  assert.equal((await host.runTurn({ token: token('user-1', []), agentId: 'catalog-agent', input: { query: 'tea' } })).reason, 'agent_scope_required');
});

test('write tool execution requires a separate tenant-scoped human approval and is single-use', async () => {
  const { host, state } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const reviewerToken = token('reviewer-1', ['agent:approve:tenant-a']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  assert.equal(pending.status, 'approval_required');
  assert.equal(state.invoked, 0);
  assert.ok(pending.approvalId);
  assert.equal(state.pending.get(pending.approvalId).argumentsDigest, pending.approvalRequest.argumentsDigest);

  const selfApproval = await host.approve({ token: token('user-1', ['agent:run:catalog-agent', 'agent:approve:tenant-a']), approvalId: pending.approvalId });
  assert.equal(selfApproval.reason, 'approval_not_available');
  const approved = await host.approve({ token: reviewerToken, approvalId: pending.approvalId });
  assert.equal(approved.status, 'approved');

  const executed = await host.runTurn({
    token: userToken, agentId: 'catalog-agent', input: { query: 'tea' }, approvalId: pending.approvalId
  });
  assert.equal(executed.status, 'completed');
  assert.equal(state.invoked, 1);

  const replay = await host.runTurn({
    token: userToken, agentId: 'catalog-agent', input: { query: 'tea' }, approvalId: pending.approvalId
  });
  assert.equal(replay.status, 'denied');
  assert.equal(state.invoked, 1);
});

test('prevents cross-tenant or self-approval and approval of expired requests', async () => {
  const { host, state } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const reviewerToken = token('reviewer-1', ['agent:approve:tenant-a']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  const stored = state.pending.get(pending.approvalId);
  stored.expiresAt = new Date(now - 1).toISOString();
  const expired = await host.approve({ token: reviewerToken, approvalId: pending.approvalId });
  assert.equal(expired.reason, 'approval_not_available');
});


test('rejects an approver from another tenant even with their own tenant approval scope', async () => {
  const { host } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  const otherTenant = signPrincipalToken({
    iss: issuer, sub: 'reviewer-b', tenant: 'tenant-b', aud: audience,
    iat: Math.floor(now / 1000) - 5, exp: Math.floor(now / 1000) + 300,
    jti: 'token-reviewer-b', scopes: ['agent:approve:tenant-a', 'agent:approve:tenant-b']
  }, pair.privateKey);
  const result = await host.approve({ token: otherTenant, approvalId: pending.approvalId });
  assert.equal(result.reason, 'approval_not_available');
});


test('approval compare-and-set rejects a request changed after the approver read it', async () => {
  const { host, state } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const reviewerToken = token('reviewer-1', ['agent:approve:tenant-a']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  assert.equal(pending.status, 'approval_required');

  state.beforeApprove = record => {
    record.argumentsDigest = 'b'.repeat(64);
  };
  const result = await host.approve({ token: reviewerToken, approvalId: pending.approvalId });
  assert.equal(result.status, 'denied');
  assert.equal(result.reason, 'approval_state_conflict');
  assert.equal(state.pending.get(pending.approvalId).status, 'pending');
  assert.equal(state.invoked, 0);
});

test('approval compare-and-set rejects cross-tenant mutation after the initial lookup', async () => {
  const { host, state } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const reviewerToken = token('reviewer-1', ['agent:approve:tenant-a']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  state.beforeApprove = record => {
    record.tenantId = 'tenant-b';
  };
  const result = await host.approve({ token: reviewerToken, approvalId: pending.approvalId });
  assert.equal(result.reason, 'approval_state_conflict');
  assert.equal(state.pending.get(pending.approvalId).status, 'pending');
  assert.equal(state.invoked, 0);
});


test('revalidates current grants immediately before consuming an approval and dispatching a tool', async () => {
  const { host, state } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const reviewerToken = token('reviewer-1', ['agent:approve:tenant-a']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  assert.equal(pending.status, 'approval_required');
  const approved = await host.approve({ token: reviewerToken, approvalId: pending.approvalId });
  assert.equal(approved.status, 'approved');

  const stored = state.pending.get(pending.approvalId);
  assert.equal(stored.status, 'approved');
  state.grantsRevoked = true;
  const result = await host.runTurn({
    token: userToken, agentId: 'catalog-agent', input: { query: 'tea' }, approvalId: pending.approvalId
  });

  assert.equal(result.status, 'denied');
  assert.equal(result.reason, 'host_capability_not_granted');
  assert.equal(stored.status, 'approved');
  assert.equal(state.consumed.has(pending.approvalId), false);
  assert.equal(state.invoked, 0);
});


test('rechecks grants after approval consumption before invoking the host handler', async () => {
  const { host, state } = setup();
  const userToken = token('user-1', ['agent:run:catalog-agent']);
  const reviewerToken = token('reviewer-1', ['agent:approve:tenant-a']);
  const pending = await host.runTurn({ token: userToken, agentId: 'catalog-agent', input: { query: 'tea' } });
  assert.equal(pending.status, 'approval_required');
  assert.equal((await host.approve({ token: reviewerToken, approvalId: pending.approvalId })).status, 'approved');

  // The retry performs an initial host load, a pre-consumption refresh,
  // then a final refresh after the one-time approval is consumed.
  state.revokeOnGrantLoad = state.grantLoads + 3;
  const result = await host.runTurn({
    token: userToken, agentId: 'catalog-agent', input: { query: 'tea' }, approvalId: pending.approvalId
  });
  assert.equal(result.status, 'denied');
  assert.equal(result.reason, 'host_capability_not_granted');
  assert.equal(state.consumed.has(pending.approvalId), true);
  assert.equal(state.invoked, 0);
});
