const CAPABILITY_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/;

const nonEmptyString = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const exactScopeString = value => nonEmptyString(value) && !value.includes('*') && !value.includes('?');
const validCapability = value => nonEmptyString(value) && value.length <= 128 && CAPABILITY_PATTERN.test(value);

const denied = reason => Object.freeze({
  allowed: false,
  requiresApproval: false,
  reason
});

const approvalRequired = () => Object.freeze({
  allowed: false,
  requiresApproval: true,
  reason: 'approval_required'
});

const matchesResourceGrant = (grant, capability, principal, resource, requireSubject) => {
  if (!grant || typeof grant !== 'object') return false;
  if (grant.capability !== capability ||
      grant.tenantId !== principal.tenantId ||
      grant.resourceType !== resource.type ||
      grant.resourceId !== resource.id) return false;
  if (requireSubject && grant.subjectId !== principal.subjectId) return false;
  return true;
};

/**
 * Evaluate one proposed tool call against trusted host and principal grants.
 *
 * This function is a pure policy decision. It does not execute tools, create
 * approvals, fetch grants, authenticate principals, or establish that its
 * arguments came from a trusted source. Call it only inside a trusted host
 * after loading the current principal and grants from authoritative systems.
 */
export function authorizeToolCall(request) {
  if (!request || typeof request !== 'object') return denied('invalid_request');

  const { agent, tool, principal, resource, hostGrants, principalGrants } = request;

  if (!agent || typeof agent !== 'object' ||
      !tool || typeof tool !== 'object' ||
      !principal || typeof principal !== 'object' ||
      !resource || typeof resource !== 'object' ||
      !Array.isArray(hostGrants) ||
      !Array.isArray(principalGrants)) return denied('invalid_request');

  if (!nonEmptyString(agent.name) ||
      !Array.isArray(agent.tools) ||
      !Array.isArray(agent.capabilities) ||
      !nonEmptyString(tool.name) ||
      !validCapability(tool.capability) ||
      !['read', 'write'].includes(tool.effect) ||
      !['required', 'none'].includes(tool.approval)) return denied('invalid_contract');

  if (!exactScopeString(principal.subjectId) ||
      !exactScopeString(principal.tenantId) ||
      !exactScopeString(resource.type) ||
      !exactScopeString(resource.id) ||
      !exactScopeString(resource.tenantId)) return denied('invalid_scope');

  if (resource.tenantId !== principal.tenantId) return denied('tenant_mismatch');
  if (!agent.tools.includes(tool.name)) return denied('tool_not_declared');
  if (!agent.capabilities.includes(tool.capability)) return denied('capability_not_declared');

  if (tool.effect === 'write' && tool.approval !== 'required') {
    return denied('unsafe_write_policy');
  }

  const hostAllowed = hostGrants.some(grant =>
    matchesResourceGrant(grant, tool.capability, principal, resource, false)
  );
  if (!hostAllowed) return denied('host_capability_not_granted');

  const principalAllowed = principalGrants.some(grant =>
    matchesResourceGrant(grant, tool.capability, principal, resource, true)
  );
  if (!principalAllowed) return denied('principal_capability_not_granted');

  if (tool.approval === 'required') return approvalRequired();

  return Object.freeze({
    allowed: true,
    requiresApproval: false,
    reason: 'authorized'
  });
}

/**
 * Validate the shape of one exact-scope capability grant.
 * Wildcards and omitted scope fields are intentionally rejected.
 */
export function isExactCapabilityGrant(grant, options = {}) {
  const requireSubject = options.requireSubject === true;
  if (!grant || typeof grant !== 'object') return false;
  return validCapability(grant.capability) &&
    exactScopeString(grant.tenantId) &&
    exactScopeString(grant.resourceType) &&
    exactScopeString(grant.resourceId) &&
    (!requireSubject || exactScopeString(grant.subjectId));
}
