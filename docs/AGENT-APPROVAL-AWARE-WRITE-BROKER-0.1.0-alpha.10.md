# Vundeka Approval-Aware Write Broker — Agent Alpha 10

Alpha 10 adds `createApprovedAgentCapabilityBroker()` for write operations that must cross from an offline agent container into a trusted host service.

It reuses the existing `createAgentHost()` independent human-approval flow and the PostgreSQL approval store. It does not create an additional approval channel.

## Exact action binding

A write call is allowed only when all of these conditions hold:

1. The top-level tool is declared by the current agent with the exact capability name.
2. The current tool declaration has `effect: 'write'` and `approval: 'required'`.
3. The caller is a verified signed principal running the scoped agent through `createAgentHost()`.
4. The separate approver has approved the exact top-level action fingerprint: principal, tenant, agent, tool, capability, resource and arguments digest.
5. `createAgentHost()` atomically consumes that one-time approval before calling the tool binding.
6. The container's one broker request has a JSON digest identical to the approved parent tool arguments digest.
7. The broker reloads the current agent declaration and current host/principal grants, then runs the existing `authorizeToolCall()` policy again.
8. The approval envelope has not already been used by another broker dispatch.

The broker permits one host operation per consumed approval envelope. The container runner automatically sets `maxBrokerCalls: 1` for this broker type and rejects a configuration that attempts to raise it.

## Why the guest cannot change the approved operation

The host runtime places the consumed approval and its digest in a private symbol-keyed context envelope. The envelope remains in the trusted host process; it is not serialized into the container request or exposed as a guest context property.

The container sends its requested operation as ordinary JSON. The host broker hashes that JSON and compares it to the digest of the arguments the approver reviewed. A modified recipient, amount, resource selector or other argument therefore fails closed before the business handler executes.

The marker is private to the internal agent package path. A plain object supplied by an application caller cannot manufacture a valid authority context.

## Usage

The parent Vundeka tool must have a write declaration, `approval: required`, and an exact capability name. The normal `createAgentHost()` and independent reviewer flow remain responsible for issuing and consuming the approval.

```js
import {
  createApprovedAgentCapabilityBroker,
  createContainerToolHandler,
  createAgentHost,
  createToolBindingRegistry
} from '@vundeka/agent';

const writeBroker = createApprovedAgentCapabilityBroker(
  { agentStore, grantStore },
  [{
    name: 'payout.submit',
    effect: 'write',
    approval: 'required',
    handler: async (action, context) => {
      // Revalidate business invariants and apply the side effect atomically
      // in the authoritative payout service/database transaction.
      return await payoutService.submit({
        tenantId: context.principal.tenantId,
        resourceId: context.resource.id,
        recipient: action.recipient,
        amount: action.amount,
        signal: context.signal
      });
    },
    maxInputBytes: 8192,
    maxOutputBytes: 8192
  }]
);

const bindingRegistry = createToolBindingRegistry([{
  binding: 'payout.submit',
  handler: createContainerToolHandler({
    image: 'registry.example.com/payout-tools@sha256:<64-hex-digest>',
    modulePath: '/opt/vundeka/tools/payout.mjs',
    exportName: 'submit',
    allowedCapabilities: ['payout.submit'],
    capabilityBroker: writeBroker,
    timeoutMs: 10000
    // maxBrokerCalls defaults to 1 for approval-bound brokers.
  })
}]);

const host = createAgentHost({
  trustedKeys, audience, agentStore, grantStore, approvalStore,
  modelAdapterResolver, resourceResolver, bindingRegistry
});
```

The image-baked tool forwards the same action argument record that was approved:

```js
export async function submit(action, context) {
  return await context.callHostCapability('payout.submit', action);
}
```

Do not transform, supplement or select a different set of action arguments inside the container. The host compares the complete broker input to the full approved parent argument digest.

## Read and write brokers

- `createAgentCapabilityBroker()` remains the read-only broker. It reloads the current declarations and grants for every call.
- `createApprovedAgentCapabilityBroker()` is for write operations. Its entries must explicitly declare `effect: 'write'` and `approval: 'required'`.
- `createHostCapabilityBroker()` remains the lower-level generic broker. Application-defined authorizers and handlers are trusted host code; it is not a replacement for the signed agent adapter or approval system.

## Failure and replay behaviour

The write broker fails closed when the authority/approval marker is missing, approval fields do not match, the broker payload digest differs, declarations change, grants are revoked, a store is unavailable, or the envelope has already been used.

Once the approval store has atomically consumed an approval, a later broker failure does not restore it. The user must request a new action and obtain a new independent approval. This prevents a failed or altered attempt from reusing an already-consumed approval.

Host handlers remain trusted code. They must enforce business invariants and commit sensitive side effects atomically in their own data store. Authorization checks do not create a distributed transaction across the approval database and the business database.

## Tests

- Host unit tests cover pending approval, independent approval, exact digest binding, grant revocation after approval consumption, single-use dispatch, modified arguments, changed declarations and replay.
- Docker integration tests execute the real approved write through the offline container and prove a modified guest payload cannot invoke the host side effect.
- The container still receives no network access, credentials, grant store, approval object or host broker implementation.
