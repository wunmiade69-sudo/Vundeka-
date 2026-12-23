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
