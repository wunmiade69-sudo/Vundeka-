import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgentTurn } from '../packages/agent/runtime.js';
import { createToolBindingRegistry } from '../packages/agent/index.js';

const agent = {
  name: 'CatalogAgent',
  model: 'catalogProfile',
  memory: 'turn',
  inputType: { kind: 'object', properties: { query: 'string' }, optionalProperties: [] },
  outputType: { kind: 'object', properties: { answer: 'string' }, optionalProperties: [] },
  tools: ['searchCatalog'],
  capabilities: ['catalog.search'],
  limits: { maxSteps: 4, timeoutMs: 5000, maxOutputBytes: 8192 }
};
const toolDeclarations = [{
  name: 'searchCatalog',
  params: ['query'],
  paramTypes: { query: 'string' },
  returnType: { kind: 'object', properties: { items: { kind: 'array', elementType: 'string' } }, optionalProperties: [] },
  capability: 'catalog.search',
  effect: 'read',
  approval: 'none',
  host: 'catalog.search'
}];
const principal = { subjectId: 'user-1', tenantId: 'tenant-1' };
const resource = { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-1' };
const hostGrants = [{ capability: 'catalog.search', tenantId: 'tenant-1', resourceType: 'catalog', resourceId: 'catalog-1' }];
const principalGrants = [{ capability: 'catalog.search', tenantId: 'tenant-1', subjectId: 'user-1', resourceType: 'catalog', resourceId: 'catalog-1' }];
const base = overrides => ({
  agent, tools: toolDeclarations, input: { query: 'tea' }, principal, hostGrants, principalGrants,
  resourceResolver: async () => resource,
  bindingRegistry: createToolBindingRegistry([{ binding: 'catalog.search', handler: async input => ({ items: [input.query] }) }]),
  modelAdapter: { async next() { return { type: 'final', output: { answer: 'found' } }; } },
  ...overrides
});

test('completes a bounded agent turn with validated output', async () => {
  const result = await runAgentTurn(base({}));
  assert.equal(result.status, 'completed');
  assert.equal(result.output.answer, 'found');
});

test('dispatches only declared, authorized tools through host bindings', async () => {
  let invoked = 0;
  let observedToolContracts;
  const result = await runAgentTurn(base({
    bindingRegistry: createToolBindingRegistry([{ binding: 'catalog.search', handler: async input => { invoked += 1; return { items: [input.query] }; } }]),
    modelAdapter: { async next({ tools, messages }) {
      observedToolContracts = tools;
      if (messages.length === 0) return { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 'tea' } };
      return { type: 'final', output: { answer: 'found' } };
    } }
  }));
  assert.equal(result.status, 'completed');
  assert.equal(invoked, 1);
  assert.equal(observedToolContracts[0].host, undefined);
});

test('denies unknown tools before host execution', async () => {
  let invoked = false;
  const result = await runAgentTurn(base({
    bindingRegistry: createToolBindingRegistry([{ binding: 'catalog.search', handler: async () => { invoked = true; return { items: [] }; } }]),
    modelAdapter: { async next() { return { type: 'tool_call', toolName: 'adminDelete', arguments: { query: 'x' } }; } }
  }));
  assert.equal(result.status, 'denied');
  assert.equal(result.reason, 'tool_not_declared');
  assert.equal(invoked, false);
});

test('stops write tools at the approval boundary without invoking handlers', async () => {
  let invoked = false;
  const writeTool = { ...toolDeclarations[0], effect: 'write', approval: 'required' };
  const result = await runAgentTurn(base({
    tools: [writeTool],
    bindingRegistry: createToolBindingRegistry([{ binding: 'catalog.search', handler: async () => { invoked = true; return { items: [] }; } }]),
    modelAdapter: { async next() { return { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 'tea' } }; } }
  }));
  assert.equal(result.status, 'approval_required');
  assert.equal(invoked, false);
});

test('rejects invalid model tool arguments and invalid tool output', async () => {
  const invalidInput = await runAgentTurn(base({
    modelAdapter: { async next() { return { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 42 } }; } }
  }));
  assert.equal(invalidInput.reason, 'invalid_tool_input');

  const invalidOutput = await runAgentTurn(base({
    bindingRegistry: createToolBindingRegistry([{ binding: 'catalog.search', handler: async () => ({ items: [42] }) }]),
    modelAdapter: { async next({ messages }) {
      return messages.length === 0
        ? { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 'tea' } }
        : { type: 'final', output: { answer: 'found' } };
    } }
  }));
  assert.equal(invalidOutput.reason, 'invalid_tool_output');
});

test('enforces step budgets and turn-only memory in the initial runtime', async () => {
  const limited = await runAgentTurn(base({
    agent: { ...agent, limits: { ...agent.limits, maxSteps: 1 } },
    modelAdapter: { async next() { return { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 'tea' } }; } }
  }));
  assert.equal(limited.status, 'limit_exceeded');

  const memory = await runAgentTurn(base({
    agent: { ...agent, memory: 'session' }
  }));
  assert.equal(memory.reason, 'unsupported_memory_scope');
});

test('validates input, output and execution budgets', async () => {
  const invalidInput = await runAgentTurn(base({ input: { query: 42 } }));
  assert.equal(invalidInput.reason, 'invalid_agent_input');

  const oversized = await runAgentTurn(base({
    agent: { ...agent, limits: { ...agent.limits, maxOutputBytes: 4 } }
  }));
  assert.equal(oversized.reason, 'output_limit_exceeded');
});

test('cancels pending model work when the caller aborts', async () => {
  const controller = new AbortController();
  const pending = runAgentTurn(base({
    signal: controller.signal,
    modelAdapter: { next: () => new Promise(() => {}) }
  }));
  controller.abort();
  const result = await pending;
  assert.equal(result.status, 'cancelled');
});

test('rejects malformed tool declarations without throwing', async () => {
  const result = await runAgentTurn(base({
    tools: [null]
  }));
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'invalid_request');
});

test('rejects accessor properties in typed inputs without invoking getters', async () => {
  let invoked = false;
  const input = {};
  Object.defineProperty(input, 'query', {
    enumerable: true,
    get() { invoked = true; return 'tea'; }
  });
  const result = await runAgentTurn(base({ input }));
  assert.equal(result.reason, 'invalid_agent_input');
  assert.equal(invoked, false);
});

test('returns timed_out when the model adapter exceeds the configured deadline', async () => {
  const result = await runAgentTurn(base({
    agent: { ...agent, limits: { ...agent.limits, timeoutMs: 10 } },
    modelAdapter: { next: () => new Promise(() => {}) }
  }));
  assert.equal(result.status, 'timed_out');
});


test('rejects accessor-backed agent contracts before reading their properties', async () => {
  let invoked = false;
  const hostileAgent = { ...agent };
  Object.defineProperty(hostileAgent, 'name', {
    enumerable: true,
    get() { invoked = true; return 'CatalogAgent'; }
  });
  const result = await runAgentTurn(base({ agent: hostileAgent }));
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'invalid_request');
  assert.equal(invoked, false);
});


test('rejects accessor-backed execution options before reading their properties', async () => {
  let invoked = false;
  const hostile = base({});
  Object.defineProperty(hostile, 'agent', {
    enumerable: true,
    get() { invoked = true; return agent; }
  });
  const result = await runAgentTurn(hostile);
  assert.equal(result.reason, 'invalid_request');
  assert.equal(invoked, false);
});

test('rejects unknown object fields at agent and tool input boundaries', async () => {
  const invalidAgentInput = await runAgentTurn(base({ input: { query: 'tea', admin: true } }));
  assert.equal(invalidAgentInput.reason, 'invalid_agent_input');

  const invalidToolInput = await runAgentTurn(base({
    modelAdapter: { async next() {
      return { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 'tea', admin: true } };
    } }
  }));
  assert.equal(invalidToolInput.reason, 'invalid_tool_input');
});

test('freezes agent input and public tool schemas passed to model providers', async () => {
  let observed = false;
  const result = await runAgentTurn(base({
    modelAdapter: { async next({ input, tools }) {
      observed = Object.isFrozen(input) && Object.isFrozen(tools[0]) &&
        Object.isFrozen(tools[0].params) && Object.isFrozen(tools[0].paramTypes);
      return { type: 'final', output: { answer: 'found' } };
    } }
  }));
  assert.equal(result.status, 'completed');
  assert.equal(observed, true);
});

test('resource resolvers cannot mutate the arguments later sent to a tool handler', async () => {
  let handlerInput;
  const result = await runAgentTurn(base({
    resourceResolver: async ({ input }) => {
      assert.equal(Object.isFrozen(input), true);
      return resource;
    },
    bindingRegistry: createToolBindingRegistry([{
      binding: 'catalog.search',
      handler: async input => {
        handlerInput = input;
        return { items: [input.query] };
      }
    }]),
    modelAdapter: { async next({ messages }) {
      return messages.length === 0
        ? { type: 'tool_call', toolName: 'searchCatalog', arguments: { query: 'tea' } }
        : { type: 'final', output: { answer: 'found' } };
    } }
  }));
  assert.equal(result.status, 'completed');
  assert.equal(handlerInput.query, 'tea');
  assert.equal(Object.isFrozen(handlerInput), true);
});
