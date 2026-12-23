# Vundeka Agent Capability Policy — Alpha 1

The `@vundeka/agent` package introduces a pure authorization decision function for one proposed tool call.

## Authorization rule

A read tool is authorized only when all of these conditions hold:

1. The agent declares the tool.
2. The agent declares the tool's required capability.
3. The principal and resource belong to the same tenant.
4. The trusted host grants that capability for the exact tenant and resource.
5. The authenticated principal is granted that capability for the exact tenant, subject and resource.

Host grants and principal grants are supplied by trusted server-side code. This library does not authenticate the principal, fetch grants, or establish that caller-provided values are trustworthy. Never expose grant construction or policy inputs to a model or browser client.

All grants are exact-scope. Wildcards, omitted scope fields and implicit global grants are not accepted for authorization.

## Write operations and approvals

A write-effect tool must declare `approval: "required"`. The policy function returns `approval_required` and does not authorize execution. This milestone deliberately has no approval-consumption bypass; a later approval service must bind approval to exact normalized arguments, principal, tenant, resource and policy version, then reauthorize immediately before execution.

## API

```js
import { authorizeToolCall } from '@vundeka/agent';

const decision = authorizeToolCall({
  agent,
  tool,
  principal: { subjectId, tenantId },
  resource: { type, id, tenantId },
  hostGrants,
  principalGrants
});

if (decision.allowed) {
  // A trusted host may proceed with the approved read operation.
}
```

The decision is pure and side-effect-free. It never invokes a host binding or model provider.

## Limitations

- No model adapter or agent execution loop.
- No tool dispatch or host binding resolver.
- No approval service or approval token.
- No persistent grant store, authentication or database integration.
- No wildcard or inherited capability grants.
- No runtime integration into compiled `.vdk` applications yet.

## Tests

Run:

```bash
node --test tests/agent-policy.test.js
```

Tests cover declaration membership, exact host/principal grants, tenant and resource isolation, wildcard denial and write approval gating.
