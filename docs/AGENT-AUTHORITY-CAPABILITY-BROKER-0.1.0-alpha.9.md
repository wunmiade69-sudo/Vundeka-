# Vundeka Authority-Aware Agent Capability Broker — Alpha 9

Alpha 9 connects the offline container broker to Vundeka's signed agent identity and exact-scope authorization engine.

## What changed

`createAgentCapabilityBroker({ agentStore, grantStore }, entries, options?)` creates a host-only broker for read capabilities. Unlike the generic `createHostCapabilityBroker()`, entries do not accept an application-supplied `authorize` callback. Authorization is fixed to Vundeka's trusted store and policy flow.

For each broker request the adapter:
1. Requires the private execution marker inserted only by `createAgentHost()` after it verifies the Ed25519 principal token and `agent:run:<agentId>` scope.
2. Requires the verified agent ID, agent name, parent tool name, principal and resource to be present in the host invocation context.
3. Reloads the agent configuration from `agentStore.get(agentId, principal)`.
4. Verifies the refreshed agent name, declared parent tool, and declared capability.
5. Requires the parent tool to be a read tool with `approval: none`.
6. Reloads current host and principal grants from `grantStore.load()` for the exact principal, capability, tenant and resource.
7. Uses the existing `authorizeToolCall()` policy and dispatches only when the decision is exactly allowed.

No authorization result is cached. Agent or grant store failure, missing declarations, malformed records, tenant/resource mismatch, a revoked grant, or an absent private host marker denies the request.

## Usage

Create the authority broker with the same trusted stores used by the agent host. Register the container handler as a normal host binding; then pass those stores into `createAgentHost()`.

```js
import {
  createAgentCapabilityBroker,
  createContainerToolHandler,
  createAgentHost,
  createToolBindingRegistry
} from '@vundeka/agent';

const agentCapabilityBroker = createAgentCapabilityBroker(
  { agentStore, grantStore },
  [{
    name: 'catalog.read',
    handler: async (input, context) => catalogService.readItem({
      tenantId: context.principal.tenantId,
      catalogId: context.resource.id,
      itemId: input.itemId,
      signal: context.signal
    }),
    maxInputBytes: 8192,
    maxOutputBytes: 8192
  }]
);

const bindings = createToolBindingRegistry([{
  binding: 'catalog.lookup',
  handler: createContainerToolHandler({
    image: 'registry.example.com/catalog-tools@sha256:<64-hex-digest>',
    modulePath: '/opt/vundeka/tools/catalog.mjs',
    exportName: 'lookup',
    allowedCapabilities: ['catalog.read'],
    capabilityBroker: agentCapabilityBroker,
    maxBrokerCalls: 8
  })
}]);

const agentHost = createAgentHost({
  trustedKeys, audience, agentStore, grantStore, approvalStore,
  modelAdapterResolver, resourceResolver, bindingRegistry: bindings
});
```

The agent declaration must include `catalog.read` in its capabilities, and the parent tool must be declared as read-only with no approval requirement. The broker reload checks the current parent tool declaration and current grants on each operation.

## Important security properties

- The private authority marker is not exported through the package API and is not serialized into the container. It is propagated only through the trusted runtime-to-host-handler path.
- Direct calls to the authority broker with hand-built principal/resource objects are rejected.
- The container remains network-disabled. Only exact allowlisted operation names can be requested.
- Broker entries are read-only. Write and approval-requiring registrations are rejected. Existing top-level write tools continue to use the separate approval flow.
- The application-provided broker handler is still trusted host code. It must validate capability input and protect business invariants/side effects atomically. A read capability must not perform writes.
- This adapter assumes `createAgentHost()` and its runtime/binding path are the entry point for tool execution. Do not expose raw broker dispatch to unauthenticated application routes or callers.

## Tests

The authority broker tests cover signed host context, exact agent/tool/capability declarations, current store reload, revocation, store failures, read-only enforcement, and rejection of fabricated broker context. Docker CI verifies the same flow end-to-end from an offline container through the signed host runtime, including grant revocation between calls.
