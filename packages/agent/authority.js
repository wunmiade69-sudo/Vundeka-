import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { runAgentTurn } from './runtime.js';
import { AGENT_AUTHORITY_CONTEXT } from './authority-context.js';

const TOKEN_PREFIX = 'vdk1';
const TOKEN_MAX_BYTES = 8192;
const TOKEN_MAX_LIFETIME_SECONDS = 15 * 60;
const text = (value, max = 256) => typeof value === 'string' && value.length > 0 &&
  value.trim() === value && value.length <= max;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
  Reflect.ownKeys(value).every(key => typeof key === 'string' &&
    Object.prototype.hasOwnProperty.call(Object.getOwnPropertyDescriptor(value, key) || {}, 'value'));
const keyId = key => {
  const publicKey = key?.type === 'public' ? key : createPublicKey(key);
  return createHash('sha256').update(
    publicKey.export({ type: 'spki', format: 'der' })
  ).digest('hex');
};
const encode = value => Buffer.from(value).toString('base64url');
const decode = value => Buffer.from(value, 'base64url');

function validateClaims(claims, audience, nowSeconds, maxLifetimeSeconds) {
  if (!isRecord(claims) || Object.keys(claims).sort().join(',') !==
      ['aud', 'exp', 'iat', 'iss', 'jti', 'scopes', 'sub', 'tenant'].sort().join(',')) return false;
  return text(claims.iss) && text(claims.sub) && text(claims.tenant) &&
    claims.aud === audience && text(claims.jti) &&
    Number.isSafeInteger(claims.iat) && Number.isSafeInteger(claims.exp) &&
    claims.iat <= nowSeconds + 30 && claims.exp > nowSeconds &&
    claims.exp > claims.iat && claims.exp - claims.iat <= maxLifetimeSeconds &&
    Array.isArray(claims.scopes) && claims.scopes.length <= 128 &&
    claims.scopes.every(scope => text(scope, 256)) &&
    new Set(claims.scopes).size === claims.scopes.length;
}

/** Issue a short-lived Ed25519 principal token from a trusted identity service. */
export function signPrincipalToken(claims, privateKeyInput) {
  if (!isRecord(claims)) throw new TypeError('Principal claims must be a plain record.');
  const privateKey = privateKeyInput?.type === 'private' ? privateKeyInput : createPrivateKey(privateKeyInput);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new TypeError('Principal tokens require an Ed25519 key.');
  const payload = encode(JSON.stringify(claims));
  const id = keyId(privateKey);
  const signed = sign(null, Buffer.from(TOKEN_PREFIX + '.' + id + '.' + payload), privateKey);
  return TOKEN_PREFIX + '.' + id + '.' + payload + '.' + signed.toString('base64url');
}

/** Verify a signed identity token against independently provisioned issuer keys. */
export function verifyPrincipalToken(token, {
  trustedKeys, audience, now = Date.now(), maxLifetimeSeconds = TOKEN_MAX_LIFETIME_SECONDS
} = {}) {
  try {
    if (!text(token, TOKEN_MAX_BYTES) || !Number.isFinite(now) || !text(audience) ||
        !Number.isSafeInteger(maxLifetimeSeconds) || maxLifetimeSeconds < 1 || maxLifetimeSeconds > 3600) return null;
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== TOKEN_PREFIX || !/^[a-f0-9]{64}$/.test(parts[1])) return null;
    const entry = trustedKeys instanceof Map ? trustedKeys.get(parts[1]) :
      (isRecord(trustedKeys) ? trustedKeys[parts[1]] : null);
    const publicKey = entry?.publicKey || entry?.key || entry;
    const issuer = entry?.issuer;
    if (!publicKey) return null;
    const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey);
    if (key.asymmetricKeyType !== 'ed25519' || keyId(key) !== parts[1]) return null;
    const signed = TOKEN_PREFIX + '.' + parts[1] + '.' + parts[2];
    const signature = decode(parts[3]);
    if (signature.toString('base64url') !== parts[3] ||
        !verify(null, Buffer.from(signed), key, signature)) return null;
    const payloadBytes = decode(parts[2]);
    if (payloadBytes.byteLength > 4096) return null;
    const payloadText = payloadBytes.toString('utf8');
    const claims = JSON.parse(payloadText);
    if (JSON.stringify(claims) !== payloadText ||
        !validateClaims(claims, audience, Math.floor(now / 1000), maxLifetimeSeconds) ||
        (issuer && claims.iss !== issuer)) return null;
    return Object.freeze({
      subjectId: claims.sub,
      tenantId: claims.tenant,
      issuer: claims.iss,
      tokenId: claims.jti,
      scopes: Object.freeze([...claims.scopes]),
      issuedAt: claims.iat,
      expiresAt: claims.exp
    });
  } catch {
    return null;
  }
}

/**
 * Trusted server-side agent host. It never accepts principal or grant objects
 * from the model/client: identity is signature-verified and grants are loaded
 * from authoritative stores for each turn.
 *
 * approvalStore must implement atomic create/get/approve/consume operations.
 * consumeApproved must compare the exact action fingerprint and consume once.
 */
export function createAgentHost(ports) {
  if (!isRecord(ports)) throw new TypeError('Agent host adapters are required.');
  const {
    trustedKeys, audience, agentStore, grantStore, approvalStore,
    modelAdapterResolver, resourceResolver, bindingRegistry, now = () => Date.now()
  } = ports;
  if (!text(audience) || !agentStore || typeof agentStore.get !== 'function' ||
      !grantStore || typeof grantStore.load !== 'function' ||
      !approvalStore || typeof approvalStore.createPending !== 'function' ||
      typeof approvalStore.getPending !== 'function' ||
      typeof approvalStore.approvePending !== 'function' ||
      typeof approvalStore.consumeApproved !== 'function' ||
      typeof modelAdapterResolver !== 'function' || typeof resourceResolver !== 'function' ||
      !bindingRegistry || typeof now !== 'function') {
    throw new TypeError('Agent host requires trusted identity, agent, grant, approval and tool adapters.');
  }

  const authenticate = token => {
    const principal = verifyPrincipalToken(token, { trustedKeys, audience, now: now() });
    if (!principal) throw new Error('unauthenticated');
    return principal;
  };

  async function runTurn({ token, agentId, input, approvalId, signal, onEvent }) {
    let principal;
    try { principal = authenticate(token); }
    catch { return Object.freeze({ status: 'denied', reason: 'unauthenticated', trace: Object.freeze([]) }); }
    if (!text(agentId) || !principal.scopes.includes('agent:run:' + agentId)) {
      return Object.freeze({ status: 'denied', reason: 'agent_scope_required', trace: Object.freeze([]) });
    }
    let config;
    try { config = await agentStore.get(agentId, principal); }
    catch { return Object.freeze({ status: 'denied', reason: 'agent_store_unavailable', trace: Object.freeze([]) }); }
    if (!isRecord(config) || !isRecord(config.agent) || !Array.isArray(config.tools)) {
      return Object.freeze({ status: 'denied', reason: 'agent_not_found', trace: Object.freeze([]) });
    }
    let grants;
    try { grants = await grantStore.load({ principal, agent: config.agent }); }
    catch { return Object.freeze({ status: 'denied', reason: 'grant_store_unavailable', trace: Object.freeze([]) }); }
    if (!isRecord(grants) || !Array.isArray(grants.hostGrants) || !Array.isArray(grants.principalGrants)) {
      return Object.freeze({ status: 'denied', reason: 'grant_store_unavailable', trace: Object.freeze([]) });
    }
    let modelAdapter;
    try { modelAdapter = await modelAdapterResolver({ agent: config.agent, principal }); }
    catch { return Object.freeze({ status: 'failed', reason: 'model_adapter_unavailable', trace: Object.freeze([]) }); }
    const approvalResolver = approvalId === undefined ? undefined : async request => {
      const record = await approvalStore.consumeApproved(approvalId, {
        subjectId: principal.subjectId,
        tenantId: principal.tenantId,
        agentName: request.agent.name,
        toolName: request.tool.name,
        capability: request.tool.capability,
        resourceType: request.resource.type,
        resourceId: request.resource.id,
        argumentsDigest: request.argumentsDigest,
        consumedAt: new Date(now()).toISOString()
      });
      return record;
    };
    const authorizationResolver = async ({ agent, tool, resource }) => {
      const current = await grantStore.load({ principal, agent, tool, resource });
      if (!isRecord(current) || !Array.isArray(current.hostGrants) ||
          !Array.isArray(current.principalGrants)) {
        throw new Error('grant_store_unavailable');
      }
      return current;
    };
    const result = await runAgentTurn({
      authorityContext: AGENT_AUTHORITY_CONTEXT,
      agentId,
      agent: config.agent,
      tools: config.tools,
      input,
      principal: { subjectId: principal.subjectId, tenantId: principal.tenantId },
      hostGrants: grants.hostGrants,
      principalGrants: grants.principalGrants,
      authorizationResolver,
      modelAdapter,
      resourceResolver,
      bindingRegistry,
      signal,
      onEvent,
      ...(approvalId !== undefined ? { approvalId, approvalResolver } : {})
    });
    if (result.status !== 'approval_required' || !result.approvalRequest) return result;
    let pending;
    try {
      pending = await approvalStore.createPending({
        ...result.approvalRequest,
        status: 'pending',
        createdAt: new Date(now()).toISOString(),
        expiresAt: new Date(now() + 10 * 60 * 1000).toISOString()
      });
    } catch {
      return Object.freeze({ status: 'failed', reason: 'approval_store_unavailable', trace: result.trace });
    }
    if (!isRecord(pending) || !text(pending.approvalId)) {
      return Object.freeze({ status: 'failed', reason: 'approval_store_unavailable', trace: result.trace });
    }
    return Object.freeze({ ...result, approvalId: pending.approvalId });
  }

  async function approve({ token, approvalId }) {
    let approver;
    try { approver = authenticate(token); }
    catch { return Object.freeze({ status: 'denied', reason: 'unauthenticated' }); }
    if (!text(approvalId) || !approver.scopes.includes('agent:approve:' + approver.tenantId)) {
      return Object.freeze({ status: 'denied', reason: 'approval_scope_required' });
    }
    let pending;
    try { pending = await approvalStore.getPending(approvalId); }
    catch { return Object.freeze({ status: 'failed', reason: 'approval_store_unavailable' }); }
    const expiresAt = isRecord(pending) ? Date.parse(pending.expiresAt) : NaN;
    const resource = isRecord(pending?.resource) ? pending.resource : null;
    if (!isRecord(pending) || pending.status !== 'pending' ||
        pending.tenantId !== approver.tenantId || pending.subjectId === approver.subjectId ||
        !text(pending.subjectId) || !text(pending.agentName) || !text(pending.toolName) ||
        !text(pending.capability) || !resource || !text(resource.type) || !text(resource.id) ||
        resource.tenantId !== pending.tenantId || !/^[a-f0-9]{64}$/.test(pending.argumentsDigest || '') ||
        !Number.isFinite(expiresAt) || expiresAt <= now()) {
      return Object.freeze({ status: 'denied', reason: 'approval_not_available' });
    }
    let updated;
    try {
      const approvedAt = new Date(now()).toISOString();
      updated = await approvalStore.approvePending(approvalId, {
        expectedStatus: 'pending',
        tenantId: approver.tenantId,
        subjectId: pending.subjectId,
        agentName: pending.agentName,
        toolName: pending.toolName,
        capability: pending.capability,
        resourceType: resource.type,
        resourceId: resource.id,
        argumentsDigest: pending.argumentsDigest,
        approvedBy: approver.subjectId,
        approvedAt
      });
    } catch {
      return Object.freeze({ status: 'failed', reason: 'approval_store_unavailable' });
    }
    return updated?.status === 'approved'
      ? Object.freeze({ status: 'approved', approvalId })
      : Object.freeze({ status: 'denied', reason: 'approval_state_conflict' });
  }

  return Object.freeze({ runTurn, approve });
}
