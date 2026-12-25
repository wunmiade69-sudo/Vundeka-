import { createHash } from 'node:crypto';
import { authorizeToolCall, isPlainDataArray, isPlainDataRecord } from './policy.js';
import { resolveToolBinding } from './bindings.js';
import { AGENT_AUTHORITY_CONTEXT, AGENT_APPROVAL_CONTEXT } from './authority-context.js';

const MAX_TYPE_DEPTH = 32;
const MAX_ARRAY_ITEMS = 10000;
const MAX_OBJECT_PROPERTIES = 256;

const immutableDataCopy = (value, seen = new Set(), depth = 0) => {
  if (depth > MAX_TYPE_DEPTH) throw new RangeError('Agent contract data exceeds maximum nesting depth.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (!isPlainDataArray(value) || seen.has(value)) throw new TypeError('Agent contract arrays must be dense and acyclic.');
    seen.add(value);
    const result = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      result.push(immutableDataCopy(descriptor.value, seen, depth + 1));
    }
    seen.delete(value);
    return Object.freeze(result);
  }
  if (!isPlainDataRecord(value) || seen.has(value)) {
    throw new TypeError('Agent contract objects must be plain, accessor-free and acyclic.');
  }
  seen.add(value);
  const result = Object.create(null);
  for (const key of Object.keys(value)) {
    result[key] = immutableDataCopy(Object.getOwnPropertyDescriptor(value, key).value, seen, depth + 1);
  }
  seen.delete(value);
  return Object.freeze(result);
};

const isSafeTypeDescriptor = (type, depth = 0) => {
  if (depth > MAX_TYPE_DEPTH) return false;
  if (typeof type === 'string') return ['string', 'number', 'boolean', 'null'].includes(type);
  if (!isPlainDataRecord(type)) return false;
  if (type.kind === 'union') {
    return isPlainDataArray(type.types) && type.types.length >= 2 &&
      type.types.length <= 32 && type.types.every(item => isSafeTypeDescriptor(item, depth + 1));
  }
  if (type.kind === 'array') return isSafeTypeDescriptor(type.elementType, depth + 1);
  if (type.kind === 'object') {
    if (!isPlainDataRecord(type.properties) ||
        Object.keys(type.properties).length > MAX_OBJECT_PROPERTIES ||
        (type.optionalProperties !== undefined && !isPlainDataArray(type.optionalProperties))) return false;
    const optional = type.optionalProperties || [];
    return optional.every(key => typeof key === 'string' && Object.hasOwn(type.properties, key)) &&
      new Set(optional).size === optional.length &&
      Object.values(type.properties).every(item => isSafeTypeDescriptor(item, depth + 1));
  }
  return false;
};

const dataProperty = (value, key) => {
  if (!value || typeof value !== 'object') return { found: false };
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) return { found: false };
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) return { found: true, accessor: true };
    return { found: true, value: descriptor.value };
  } catch {
    return { found: false };
  }
};

const normalizeValue = (value, type, depth = 0) => {
  if (depth > MAX_TYPE_DEPTH) return { valid: false };
  if (typeof type === 'string') {
    if (type === 'null') return { valid: value === null, value };
    if (type === 'string' || type === 'number' || type === 'boolean') {
      return { valid: typeof value === type && (type !== 'number' || Number.isFinite(value)), value };
    }
    return { valid: false };
  }
  if (!type || typeof type !== 'object') return { valid: false };
  if (type.kind === 'union' && Array.isArray(type.types) && type.types.length <= 32) {
    for (const member of type.types) {
      const result = normalizeValue(value, member, depth + 1);
      if (result.valid) return result;
    }
    return { valid: false };
  }
  if (type.kind === 'array') {
    if (!isPlainDataArray(value) || value.length > MAX_ARRAY_ITEMS) return { valid: false };
    const result = [];
    for (let index = 0; index < value.length; index += 1) {
      const item = dataProperty(value, String(index));
      if (!item.found || item.accessor) return { valid: false };
      const normalized = normalizeValue(item.value, type.elementType, depth + 1);
      if (!normalized.valid) return { valid: false };
      result.push(normalized.value);
    }
    return { valid: true, value: result };
  }
  if (type.kind === 'object') {
    if (!isPlainDataRecord(value)) return { valid: false };
    const properties = type.properties || {};
    if (Object.keys(value).some(key => !Object.hasOwn(properties, key))) return { valid: false };
    const entries = Object.entries(properties);
    if (entries.length > MAX_OBJECT_PROPERTIES) return { valid: false };
    const optional = new Set(type.optionalProperties || []);
    const normalized = Object.create(null);
    for (const [key, propertyType] of entries) {
      const property = dataProperty(value, key);
      if (!property.found) {
        if (optional.has(key)) continue;
        return { valid: false };
      }
      if (property.accessor) return { valid: false };
      const item = normalizeValue(property.value, propertyType, depth + 1);
      if (!item.valid) return { valid: false };
      normalized[key] = item.value;
    }
    return { valid: true, value: normalized };
  }
  return { valid: false };
};

const byteLength = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const emit = (onEvent, type, details = {}) => {
  if (typeof onEvent !== 'function') return;
  try {
    onEvent(Object.freeze({ type, ...details }));
  } catch {
    // Observability callbacks must not alter execution decisions.
  }
};

const abortable = (promise, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) {
    reject(signal.reason || new Error('Execution aborted'));
    return;
  }
  const onAbort = () => {
    signal.removeEventListener('abort', onAbort);
    reject(signal.reason || new Error('Execution aborted'));
  };
  signal.addEventListener('abort', onAbort, { once: true });
  Promise.resolve(promise).then(
    value => { signal.removeEventListener('abort', onAbort); resolve(value); },
    error => { signal.removeEventListener('abort', onAbort); reject(error); }
  );
});

const finish = (status, reason, trace, extra = {}) => Object.freeze({
  status, reason, trace: Object.freeze([...trace]), ...extra
});

/**
 * Run one bounded agent turn using an injected provider-neutral model adapter.
 * Only trusted host code should supply the adapter, grants, resource resolver
 * and binding registry. No model credentials are read or passed by this package.
 */
export async function runAgentTurn(options) {
  const trace = [];
  if (!isPlainDataRecord(options)) return finish('failed', 'invalid_request', trace);
  const {
    agent: suppliedAgent, tools: suppliedTools, input: suppliedInput, modelAdapter, agentId,
    principal: suppliedPrincipal, hostGrants: suppliedHostGrants,
    principalGrants: suppliedPrincipalGrants, resourceResolver, bindingRegistry,
    authorizationResolver, signal, onEvent, approvalId, approvalResolver, authorityContext
  } = options;
  if (!isPlainDataRecord(suppliedAgent) || typeof suppliedAgent.name !== 'string' || typeof suppliedAgent.model !== 'string' ||
      !isPlainDataArray(suppliedAgent.tools) || !suppliedAgent.tools.every(name => typeof name === 'string' && name.length > 0) ||
      new Set(suppliedAgent.tools).size !== suppliedAgent.tools.length ||
      !isPlainDataArray(suppliedAgent.capabilities) || !suppliedAgent.capabilities.every(name => typeof name === 'string' && name.length > 0) ||
      !isPlainDataRecord(suppliedAgent.limits) ||
      !isSafeTypeDescriptor(suppliedAgent.inputType) || !isSafeTypeDescriptor(suppliedAgent.outputType) ||
      !isPlainDataArray(suppliedTools) ||
      suppliedTools.some(tool => !isPlainDataRecord(tool) || typeof tool.name !== 'string' ||
        !isPlainDataArray(tool.params) || !tool.params.every(name => typeof name === 'string' && name.length > 0) ||
        !isPlainDataRecord(tool.paramTypes) || !isSafeTypeDescriptor(tool.returnType) ||
        !isSafeTypeDescriptor({ kind: 'object', properties: tool.paramTypes, optionalProperties: [] }) ||
        !['read', 'write'].includes(tool.effect) || !['required', 'none'].includes(tool.approval) ||
        typeof tool.capability !== 'string' || typeof tool.host !== 'string') ||
      new Set(suppliedTools.map(tool => tool.name)).size !== suppliedTools.length ||
      !isPlainDataArray(suppliedHostGrants) || !isPlainDataArray(suppliedPrincipalGrants) ||
      !isPlainDataRecord(suppliedPrincipal) ||
      !modelAdapter || typeof modelAdapter.next !== 'function' ||
      typeof resourceResolver !== 'function' || !bindingRegistry ||
      (approvalResolver !== undefined && typeof approvalResolver !== 'function') ||
      (authorizationResolver !== undefined && typeof authorizationResolver !== 'function') ||
      (agentId !== undefined && (typeof agentId !== 'string' || agentId.length === 0 || agentId.trim() !== agentId || agentId.length > 256)) ||
      (authorityContext !== undefined && authorityContext !== AGENT_AUTHORITY_CONTEXT) ||
      (approvalId !== undefined && (typeof approvalId !== 'string' || approvalId.length > 128)) ||
      (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function'))) {
    return finish('failed', 'invalid_request', trace);
  }
  let agent, tools, input, principal, hostGrants, principalGrants;
  try {
    agent = immutableDataCopy(suppliedAgent);
    tools = immutableDataCopy(suppliedTools);
    input = immutableDataCopy(suppliedInput);
    principal = immutableDataCopy(suppliedPrincipal);
    hostGrants = immutableDataCopy(suppliedHostGrants);
    principalGrants = immutableDataCopy(suppliedPrincipalGrants);
  } catch {
    return finish('failed', 'invalid_request', trace);
  }
  if (agent.memory !== 'turn') return finish('failed', 'unsupported_memory_scope', trace);
  const limits = agent.limits || {};
  const { maxSteps, timeoutMs, maxOutputBytes } = limits;
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > 100 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000 ||
      !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 1048576) {
    return finish('failed', 'invalid_execution_limits', trace);
  }
  const allToolsByName = new Map(tools.map(tool => [tool.name, tool]));
  if (agent.tools.some(name => !allToolsByName.has(name))) return finish('failed', 'invalid_agent_contract', trace);
  const toolByName = new Map(agent.tools.map(name => [name, allToolsByName.get(name)]));
  const publicTools = Object.freeze([...toolByName.values()].map(tool => Object.freeze({
    name: tool.name,
    params: immutableDataCopy([...(tool.params || [])]),
    paramTypes: immutableDataCopy(tool.paramTypes || {}),
    returnType: immutableDataCopy(tool.returnType)
  })));

  const normalizedInput = normalizeValue(input, agent.inputType);
  if (!normalizedInput.valid) return finish('failed', 'invalid_agent_input', trace);
  if (byteLength(normalizedInput.value) > maxOutputBytes) return finish('failed', 'output_limit_exceeded', trace);
  const safeInput = immutableDataCopy(normalizedInput.value);

  const controller = new AbortController();
  let timedOut = false;
  const forwardAbort = () => controller.abort(signal?.reason || new Error('Execution cancelled'));
  if (signal?.aborted) forwardAbort();
  else signal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Execution timed out'));
  }, timeoutMs);
  const messages = [];
  let outputBytesUsed = 0;

  try {
    emit(onEvent, 'agent.started', { agent: agent.name });
    for (let step = 1; step <= maxSteps; step += 1) {
      if (controller.signal.aborted) throw controller.signal.reason || new Error('Execution aborted');
      emit(onEvent, 'model.requested', { step });
      const response = await abortable(modelAdapter.next({
        profile: agent.model,
        agentName: agent.name,
        input: safeInput,
        tools: publicTools,
        messages: [...messages],
        step,
        signal: controller.signal
      }), controller.signal);

      const kind = dataProperty(response, 'type');
      if (!kind.found || kind.accessor || typeof kind.value !== 'string') return finish('failed', 'invalid_model_response', trace);
      if (kind.value === 'final') {
        const outputField = dataProperty(response, 'output');
        if (!outputField.found || outputField.accessor) return finish('failed', 'invalid_model_output', trace);
        const normalizedOutput = normalizeValue(outputField.value, agent.outputType);
        if (!normalizedOutput.valid) return finish('failed', 'invalid_model_output', trace);
        outputBytesUsed += byteLength(normalizedOutput.value);
        if (outputBytesUsed > maxOutputBytes) return finish('failed', 'output_limit_exceeded', trace);
        const safeOutput = immutableDataCopy(normalizedOutput.value);
        emit(onEvent, 'agent.completed', { step });
        trace.push(Object.freeze({ type: 'completed', step }));
        return finish('completed', 'ok', trace, { output: safeOutput });
      }
      if (kind.value !== 'tool_call') return finish('failed', 'invalid_model_response', trace);

      const nameField = dataProperty(response, 'toolName');
      const argsField = dataProperty(response, 'arguments');
      if (!nameField.found || nameField.accessor || typeof nameField.value !== 'string' || !argsField.found || argsField.accessor) {
        return finish('failed', 'invalid_tool_call', trace);
      }
      const tool = toolByName.get(nameField.value);
      if (!tool) return finish('denied', 'tool_not_declared', trace);
      const inputType = { kind: 'object', properties: tool.paramTypes || {}, optionalProperties: [] };
      const normalizedArgs = normalizeValue(argsField.value, inputType);
      if (!normalizedArgs.valid) return finish('failed', 'invalid_tool_input', trace);
      if (byteLength(normalizedArgs.value) > maxOutputBytes) return finish('failed', 'output_limit_exceeded', trace);
      const safeArgs = immutableDataCopy(normalizedArgs.value);

      const resolvedResource = await abortable(resourceResolver({
        tool,
        input: safeArgs,
        principal,
        signal: controller.signal
      }), controller.signal);
      if (!isPlainDataRecord(resolvedResource)) return finish('denied', 'invalid_resource_scope', trace, { tool: tool.name });
      let safeResource;
      try { safeResource = immutableDataCopy(resolvedResource); }
      catch { return finish('denied', 'invalid_resource_scope', trace, { tool: tool.name }); }
      const argumentsDigest = createHash('sha256').update(JSON.stringify(safeArgs)).digest('hex');
      let currentHostGrants = hostGrants;
      let currentPrincipalGrants = principalGrants;
      if (authorizationResolver) {
        let refreshedGrants;
        try {
          refreshedGrants = await abortable(authorizationResolver({
            agent, tool, principal, resource: safeResource, signal: controller.signal
          }), controller.signal);
        } catch {
          if (controller.signal.aborted) throw controller.signal.reason || new Error('Execution aborted');
          return finish('denied', 'grant_store_unavailable', trace, { tool: tool.name });
        }
        if (!isPlainDataRecord(refreshedGrants) ||
            !isPlainDataArray(refreshedGrants.hostGrants) ||
            !isPlainDataArray(refreshedGrants.principalGrants)) {
          return finish('denied', 'grant_store_unavailable', trace, { tool: tool.name });
        }
        try {
          currentHostGrants = immutableDataCopy(refreshedGrants.hostGrants);
          currentPrincipalGrants = immutableDataCopy(refreshedGrants.principalGrants);
        } catch {
          return finish('denied', 'grant_store_unavailable', trace, { tool: tool.name });
        }
      }
      const preflightDecision = authorizeToolCall({
        agent,
        tool,
        principal,
        resource: safeResource,
        hostGrants: currentHostGrants,
        principalGrants: currentPrincipalGrants,
        argumentsDigest
      });
      if (!preflightDecision.allowed && !preflightDecision.requiresApproval) {
        trace.push(Object.freeze({ type: 'denied', step, tool: tool.name, reason: preflightDecision.reason }));
        emit(onEvent, 'tool.denied', { step, tool: tool.name, reason: preflightDecision.reason });
        return finish('denied', preflightDecision.reason, trace, { tool: tool.name });
      }
      let approvedAction = null;
      if (approvalId !== undefined) {
        if (typeof approvalResolver !== 'function') return finish('denied', 'approval_verifier_unavailable', trace, { tool: tool.name });
        try {
          approvedAction = await abortable(approvalResolver({
            approvalId, agent, tool, argumentsDigest, resource: safeResource, principal,
            signal: controller.signal
          }), controller.signal);
        } catch {
          return finish('denied', 'approval_not_valid', trace, { tool: tool.name });
        }
        if (!isPlainDataRecord(approvedAction)) return finish('denied', 'approval_not_valid', trace, { tool: tool.name });
        if (authorizationResolver) {
          let latestGrants;
          try {
            latestGrants = await abortable(authorizationResolver({
              agent, tool, principal, resource: safeResource, signal: controller.signal
            }), controller.signal);
          } catch {
            if (controller.signal.aborted) throw controller.signal.reason || new Error('Execution aborted');
            return finish('denied', 'grant_store_unavailable', trace, { tool: tool.name });
          }
          if (!isPlainDataRecord(latestGrants) ||
              !isPlainDataArray(latestGrants.hostGrants) ||
              !isPlainDataArray(latestGrants.principalGrants)) {
            return finish('denied', 'grant_store_unavailable', trace, { tool: tool.name });
          }
          try {
            currentHostGrants = immutableDataCopy(latestGrants.hostGrants);
            currentPrincipalGrants = immutableDataCopy(latestGrants.principalGrants);
          } catch {
            return finish('denied', 'grant_store_unavailable', trace, { tool: tool.name });
          }
        }
      }
      const decision = authorizeToolCall({
        agent,
        tool,
        principal,
        resource: safeResource,
        hostGrants: currentHostGrants,
        principalGrants: currentPrincipalGrants,
        approval: approvedAction,
        argumentsDigest
      });
      if (decision.requiresApproval) {
        const approvalRequest = Object.freeze({
          agentName: agent.name,
          toolName: tool.name,
          capability: tool.capability,
          arguments: safeArgs,
          argumentsDigest,
          resource: safeResource,
          subjectId: principal.subjectId,
          tenantId: principal.tenantId
        });
        trace.push(Object.freeze({ type: 'approval_required', step, tool: tool.name }));
        emit(onEvent, 'tool.approval_required', { step, tool: tool.name });
        return finish('approval_required', decision.reason, trace, { tool: tool.name, approvalRequest });
      }
      if (!decision.allowed) {
        trace.push(Object.freeze({ type: 'denied', step, tool: tool.name, reason: decision.reason }));
        emit(onEvent, 'tool.denied', { step, tool: tool.name, reason: decision.reason });
        return finish('denied', decision.reason, trace, { tool: tool.name });
      }

      const handler = resolveToolBinding(tool, bindingRegistry);
      if (!handler) return finish('denied', 'host_binding_not_registered', trace, { tool: tool.name });
      emit(onEvent, 'tool.started', { step, tool: tool.name });
      const rawResult = await abortable(handler(safeArgs, Object.freeze({
        agentId,
        agentName: agent.name,
        toolName: tool.name,
        principal,
        resource: safeResource,
        signal: controller.signal,
        ...(authorityContext === AGENT_AUTHORITY_CONTEXT ? { [AGENT_AUTHORITY_CONTEXT]: AGENT_AUTHORITY_CONTEXT } : {}),
        ...(approvedAction ? {
          [AGENT_APPROVAL_CONTEXT]: Object.freeze({
            approval: immutableDataCopy(approvedAction),
            argumentsDigest
          })
        } : {})
      })), controller.signal);
      const normalizedResult = normalizeValue(rawResult, tool.returnType);
      if (!normalizedResult.valid) return finish('failed', 'invalid_tool_output', trace, { tool: tool.name });
      outputBytesUsed += byteLength(normalizedResult.value);
      if (outputBytesUsed > maxOutputBytes) return finish('failed', 'output_limit_exceeded', trace);
      const safeResult = immutableDataCopy(normalizedResult.value);
      trace.push(Object.freeze({ type: 'tool.completed', step, tool: tool.name }));
      emit(onEvent, 'tool.completed', { step, tool: tool.name });
      messages.push(Object.freeze({
        role: 'tool',
        toolName: tool.name,
        result: safeResult
      }));
    }
    return finish('limit_exceeded', 'max_steps_exceeded', trace);
  } catch (error) {
    if (timedOut) return finish('timed_out', 'timeout', trace);
    if (signal?.aborted || controller.signal.aborted) return finish('cancelled', 'aborted', trace);
    emit(onEvent, 'agent.failed', { reason: 'execution_error' });
    return finish('failed', 'execution_error', trace);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}
