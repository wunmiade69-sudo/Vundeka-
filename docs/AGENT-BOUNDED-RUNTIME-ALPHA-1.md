# Vundeka Bounded Agent Runtime — Alpha 1

The first `runAgentTurn()` runtime executes one bounded agent turn through an injected provider-neutral model adapter and trusted host bindings.

## Execution contract

The host supplies:
- The compiled agent declaration and input.
- The corresponding top-level tool declarations, resolved by the agent's declared tool names.
- A model adapter implementing `next()`.
- An authenticated principal and current host/principal grants.
- A trusted resource resolver that derives the exact resource scope for each tool call.
- A host tool-binding registry.
- An optional cancellation signal.

The model receives only the logical model profile, agent name, normalized input, typed tool contracts and bounded tool-result messages. Host binding identifiers, handler functions, grant records and credentials are not included in model-visible tool contracts.

## Enforcement

For every tool call, the runtime:
1. Confirms the tool is declared by the agent.
2. Validates and normalizes arguments against the tool's declared parameter types.
3. Resolves the resource scope through trusted host code.
4. Re-evaluates exact-scope host and principal authorization.
5. Resolves the host binding.
6. Invokes the handler with an AbortSignal and trusted context.
7. Validates and normalizes the tool result before returning it to the model.

Write tools stop at `approval_required`. This runtime does not implement an approval bypass.

The runtime enforces max steps, wall-clock timeout, cancellation, type depth, collection size and serialized output byte limits. It returns bounded status codes and redacted trace events rather than raw tool errors or arguments.

## Limitations

- One model request per step and one tool call per model response.
- Only `memory turn` is supported; session and user persistence are not implemented.
- Provider adapters are injected; no model provider or credential storage is included.
- The resource resolver and host handlers are trusted application code and must independently enforce authorization.
- AbortSignal cancellation is cooperative. A host handler that ignores cancellation may continue after the runtime returns a timeout/cancelled result. Side-effecting operations remain blocked pending the approval milestone.
- This is not a process sandbox; host handlers execute in the application's process.

## Tests

Run:

```bash
node --test tests/agent-runtime.test.js
```

## Trusted identity and one-time approval host

`packages/agent/authority.js` adds a server-side host boundary around `runAgentTurn()`:
- Principal identity is accepted only from short-lived Ed25519 tokens verified against independently provisioned issuer keys and an exact API audience.
- The host loads agent declarations and host/principal grants from trusted stores; callers cannot submit their own principal or grant arrays through this API.
- Agent execution requires the exact `agent:run:<agentId>` scope.
- Write-tool requests create durable pending approval records containing the exact resource and a SHA-256 fingerprint of the normalized arguments.
- A different principal in the same tenant with `agent:approve:<tenantId>` may approve the request. Self-approval and cross-tenant approval are rejected.
- Approval is a compare-and-set, not a read-then-write decision: the database transition must match the original tenant, requester, agent, tool, capability, resource and normalized-argument digest as well as pending status and expiry. A changed record fails closed.
- Execution must be retried through the trusted host with the approval ID. The approval-store adapter atomically consumes a still-valid approval only when the subject, tenant, agent, tool, capability, resource and argument fingerprint all match.
- The host reloads trusted host and principal grants for every tool call after resource resolution. For approved calls it checks grants before consuming the one-time approval and reloads them again after consumption, immediately before final authorization. Revocation or grant-store failure therefore prevents handler dispatch; an approval can be consumed if revocation races with the final check.
- Grant refresh narrows the stale-permission window but is not a transaction spanning the grant store and the business data store. Host handlers must still enforce tenant/resource authorization atomically with their own side effects where possible.

The package now includes `createPostgresApprovalStore()` and `packages/agent/sql/0001_agent_approvals.sql`. The adapter uses conditional SQL state transitions for pending → approved → consumed, checks expiry and exact action identity/digest, and makes concurrent/replayed consumption fail closed. Apply the SQL migration to the trusted application database and use a dedicated least-privilege database role. The approval store is a security-critical persistence adapter: `consumeApproved()` must retain its atomic single-use guarantee. The process-local Map in tests is not a production substitute. The token signing key belongs in an identity provider or KMS/HSM, never in the Vundeka runtime or browser. Session/user memory remains unsupported by the bounded runtime.

