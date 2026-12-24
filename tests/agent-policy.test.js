import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeToolCall, isExactCapabilityGrant } from '../packages/agent/index.js';

const agent = {
  name: 'CatalogAssistant',
  tools: ['readProduct'],
  capabilities: ['catalog.product.read']
};
const tool = {
  name: 'readProduct',
  capability: 'catalog.product.read',
  effect: 'read',
  approval: 'none'
};
const principal = { subjectId: 'user-17', tenantId: 'tenant-a' };
const resource = { type: 'product', id: 'product-42', tenantId: 'tenant-a' };
const hostGrants = [{
  capability: 'catalog.product.read',
  tenantId: 'tenant-a',
  resourceType: 'product',
  resourceId: 'product-42'
}];
const principalGrants = [{
  capability: 'catalog.product.read',
  tenantId: 'tenant-a',
  subjectId: 'user-17',
  resourceType: 'product',
  resourceId: 'product-42'
}];
const request = overrides => ({
  agent, tool, principal, resource, hostGrants, principalGrants,
  ...overrides
});

test('authorizes a read tool only when host and principal grant the exact resource', () => {
  assert.deepEqual(authorizeToolCall(request()), {
    allowed: true,
    requiresApproval: false,
    reason: 'authorized'
  });
});

test('denies tools not declared by the agent', () => {
  const result = authorizeToolCall(request({ agent: { ...agent, tools: [] } }));
  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'tool_not_declared');
});

test('denies capabilities not declared by the agent', () => {
  const result = authorizeToolCall(request({ agent: { ...agent, capabilities: [] } }));
  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'capability_not_declared');
});

test('requires both host-level and principal-level grants', () => {
  const noHostGrant = authorizeToolCall(request({ hostGrants: [] }));
  assert.equal(noHostGrant.reason, 'host_capability_not_granted');

  const noPrincipalGrant = authorizeToolCall(request({ principalGrants: [] }));
  assert.equal(noPrincipalGrant.reason, 'principal_capability_not_granted');
});

test('denies cross-tenant resources before grant evaluation', () => {
  const result = authorizeToolCall(request({
    resource: { ...resource, tenantId: 'tenant-b' }
  }));
  assert.equal(result.reason, 'tenant_mismatch');
});

test('denies a grant for a different resource even in the same tenant', () => {
  const result = authorizeToolCall(request({
    principalGrants: [{ ...principalGrants[0], resourceId: 'product-99' }]
  }));
  assert.equal(result.reason, 'principal_capability_not_granted');
});

test('denies a grant for a different principal', () => {
  const result = authorizeToolCall(request({
    principalGrants: [{ ...principalGrants[0], subjectId: 'user-18' }]
  }));
  assert.equal(result.reason, 'principal_capability_not_granted');
});

test('does not treat wildcard grants as broad authorization', () => {
  const result = authorizeToolCall(request({
    hostGrants: [{ ...hostGrants[0], resourceId: '*' }]
  }));
  assert.equal(result.reason, 'host_capability_not_granted');
});

test('write tools cannot be authorized without the approval gate', () => {
  const writeTool = { ...tool, name: 'updateProduct', effect: 'write', approval: 'required' };
  const writeAgent = { ...agent, tools: ['updateProduct'] };
  const result = authorizeToolCall(request({
    tool: writeTool,
    agent: writeAgent
  }));
  assert.deepEqual(result, {
    allowed: false,
    requiresApproval: true,
    reason: 'approval_required'
  });
});

test('rejects a write tool configured without approval', () => {
  const writeTool = { ...tool, effect: 'write', approval: 'none' };
  const result = authorizeToolCall(request({ tool: writeTool }));
  assert.equal(result.reason, 'unsafe_write_policy');
});

test('rejects malformed policy contexts and malformed grants', () => {
  assert.equal(authorizeToolCall(null).reason, 'invalid_request');
  assert.equal(authorizeToolCall(request({ principal: {} })).reason, 'invalid_scope');
  assert.equal(isExactCapabilityGrant(hostGrants[0]), true);
  assert.equal(isExactCapabilityGrant(principalGrants[0], { requireSubject: true }), true);
  assert.equal(isExactCapabilityGrant({ ...hostGrants[0], resourceId: '*' }), false);
  assert.equal(authorizeToolCall(request({ resource: { ...resource, id: '*' } })).reason, 'invalid_scope');
  assert.equal(isExactCapabilityGrant({ ...principalGrants[0], subjectId: '' }, { requireSubject: true }), false);
});


test('rejects accessor-backed authorization fields without invoking getters', () => {
  let invoked = false;
  const hostilePrincipal = { tenantId: 'tenant-a' };
  Object.defineProperty(hostilePrincipal, 'subjectId', {
    enumerable: true,
    get() { invoked = true; return 'user-17'; }
  });
  const result = authorizeToolCall(request({ principal: hostilePrincipal }));
  assert.equal(result.reason, 'invalid_request');
  assert.equal(invoked, false);
});

test('rejects sparse and accessor-backed grant arrays', () => {
  const sparse = new Array(1);
  assert.equal(authorizeToolCall(request({ hostGrants: sparse })).reason, 'invalid_request');

  let invoked = false;
  const grant = { tenantId: 'tenant-a', resourceType: 'product', resourceId: 'product-42' };
  Object.defineProperty(grant, 'capability', {
    enumerable: true,
    get() { invoked = true; return 'catalog.product.read'; }
  });
  assert.equal(authorizeToolCall(request({ hostGrants: [grant] })).reason, 'invalid_request');
  assert.equal(invoked, false);
});


test('rejects accessor-backed request envelopes without invoking getters', () => {
  let invoked = false;
  const hostileRequest = {};
  Object.defineProperty(hostileRequest, 'agent', {
    enumerable: true,
    get() { invoked = true; return agent; }
  });
  assert.equal(authorizeToolCall(hostileRequest).reason, 'invalid_request');
  assert.equal(invoked, false);
});
