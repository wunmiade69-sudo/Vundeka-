# Vundeka Agent-Native Language Model — Design RFC

**Status:** Proposed architecture; not implemented  
**Scope:** First-class agent declarations, typed tools, capability authorization and controlled execution  
**Relationship:** Implements Phase B of the [Vundeka Product Vision](PRODUCT-VISION.md)

## 1. Design objective

Vundeka's defining feature should be that an intelligent agent is a declared, typed and permission-bounded program entity. It must not be an ordinary function with an LLM call hidden inside it, nor a privileged process that can freely access application resources.

An agent may reason over model output and request tool operations. It cannot grant itself permissions, create credentials, bypass host authorization or treat its own generated text as proof of approval.

This RFC defines the intended architecture and a staged implementation contract. It does not claim that agent syntax, an agent runtime or tool authorization is already available.

## 2. Core abstractions

### 2.1 Agent declaration

An agent declaration defines:

- A stable application-scoped identity.
- A model profile reference, not an API key or raw provider credential.
- A typed input and output contract.
- An explicit set of tools it may request.
- A capability ceiling enforced by the host runtime.
- Memory scope and retention policy.
- Step, time, token and output budgets.
- Approval requirements for sensitive operations.
- Structured lifecycle and audit events.

The declaration is policy and contract. It is not a grant of ambient access.

### 2.2 Tool contract

A tool is a typed operation exposed to an agent through a trusted host binding. Its contract contains:

- Stable tool identifier and version.
- Typed input and output schemas.
- Required capability identifiers.
- Side-effect classification.
- Approval policy.
- Timeout and payload limits.
- Error contract and idempotency expectations where applicable.

Tool implementation runs outside model control. A model can request a tool call, but the runtime validates the request and the host authorizes it before execution.

### 2.3 Capability

A capability is a named, narrow permission such as `catalog.read`, `support.case.update` or `invoice.issue`.

Capabilities should be:
- Explicitly declared and granted by trusted application configuration.
- Scoped to the relevant tenant, user, resource and operation.
- Checked at execution time, not merely during compilation.
- Non-escalating: agents cannot mint, widen or delegate their own authority.
- Revocable without recompiling the application.

Avoid broad permissions such as `database.admin`, `filesystem.all` or `network.any` in ordinary application agents.

### 2.4 Model profile

Source code refers to a logical model profile, for example `supportReasoning`. The host maps that profile to an approved provider/model and supplies credentials outside the application bundle.

The model adapter normalizes structured output, tool-call requests, usage, cancellation and provider errors. Provider selection must not change the agent's capabilities.

### 2.5 Memory

Memory is an explicitly configured data store, not an implicit transcript with unlimited retention.

Supported scopes should be introduced in stages:
- `turn`: available only during one execution.
- `session`: scoped to an authenticated application session.
- `user`: durable user-scoped memory, subject to retention and deletion policy.

Every memory operation must enforce tenant and subject boundaries. Memory retrieval is data, not instructions; retrieved content cannot override system policy or grant capabilities.

## 3. Proposed source shape

The following is a design sketch, not accepted grammar or executable syntax. It illustrates the intended declarations while leaving exact punctuation and type syntax to a parser RFC.

```vundeka
type SupportQuestion = {
  caseId: string,
  question: string
}

type SupportAnswer = {
  answer: string,
  sources: string[]
}

tool findHelpArticles(input: { query: string }): { articles: string[] }
  capability "help.articles.read"
  effects read
  host "support.searchArticles"

tool updateSupportCase(input: { caseId: string, note: string }): { updated: boolean }
  capability "support.case.update"
  effects write
  approval required
  host "support.updateCase"

agent SupportAssistant {
  input SupportQuestion
  output SupportAnswer

  model supportReasoning
  tools [findHelpArticles, updateSupportCase]

  capabilities [
    "help.articles.read",
    "support.case.update"
  ]

  memory session

  limits {
    maxSteps: 8,
    timeoutMs: 15000,
    maxOutputBytes: 32768
  }
}
```

The application host must still grant the agent an effective capability set. The declaration is an upper bound, not an authorization token. If the host grants fewer capabilities, the agent receives only that smaller set.

A future invocation API could look like:

```vundeka
let answer = await SupportAssistant.run(question)
```

The exact invocation, streaming and cancellation syntax depends on Vundeka's async language design and must not be introduced as a one-off special case.

## 4. Authorization model

Authorization must be enforced outside the model and at every tool execution.

The effective permission set is the intersection of:

1. Capabilities declared by the agent.
2. Capabilities granted by trusted host configuration.
3. Permissions of the authenticated user or service principal.
4. Resource-level authorization, including tenant isolation and database policies.
5. Current policy and revocation state.

A tool call is rejected if any required check fails. A previous successful call does not authorize future calls.

The model cannot:
- Add tools to its own declaration.
- Change its capability set.
- supply or retrieve provider secrets.
- bypass tenant or user scoping.
- approve its own sensitive operation.
- turn a denied call into an allowed call by asking another agent.

Tool output and retrieved memory are untrusted data. They must be bounded, encoded and validated before use.

## 5. Human approval

Approval is required for operations classified as sensitive or consequential, including actions such as issuing payments, publishing releases, deleting records or changing access controls.

The intended approval flow is:

1. Agent proposes a typed tool call.
2. Runtime validates the input and authorization context.
3. Runtime creates a pending approval record containing the exact operation, normalized arguments, requester, resource scope and policy version.
4. An authorized human reviews and approves or rejects that exact operation.
5. The host revalidates authorization, resource state and approval expiry.
6. The host executes at most the approved operation and records the result.

Approval must be bound to an immutable operation digest. Changing arguments, target resource, tenant, user or operation invalidates the approval. Model-generated text such as "the user approved" is never approval evidence.

## 6. Execution lifecycle

A controlled execution should have explicit states:

`created → authorized → running → awaiting_approval → running → completed`

Terminal alternatives include `denied`, `failed`, `cancelled` and `timed_out`.

The runtime must enforce:
- Maximum agent steps and tool-call count.
- Wall-clock deadline and cancellation propagation.
- Model token and output limits where provider usage permits.
- Tool-specific input, output and timeout limits.
- Bounded memory reads and writes.
- Loop and repeated-call protection.
- Structured tracing with sensitive-value redaction.

A model response is never executed as arbitrary source code. Agents interact with the application only through registered typed tools and explicitly exposed data.

## 7. Runtime architecture

The initial implementation should use a small set of independently testable modules:

| Module | Responsibility |
|---|---|
| Agent declaration parser | Parse agent and tool declarations into AST nodes. |
| Agent semantic checker | Validate identifiers, contracts, references, capability declarations and limits. |
| Agent registry | Resolve declared agents, tool contracts and model profiles. |
| Policy engine | Calculate effective capabilities and authorize every call. |
| Model adapter | Normalize provider requests, structured responses, usage and errors. |
| Tool dispatcher | Validate arguments, invoke host bindings and validate results. |
| Approval service | Create, expire and consume approvals bound to exact operations. |
| Execution runtime | Enforce lifecycle, budgets, cancellation and trace events. |
| Audit sink | Persist bounded, redacted execution records through a host adapter. |

The compiler should validate static contracts, but runtime authorization remains mandatory because users, policies, credentials and resource ownership can change after compilation.

## 8. Security invariants

These invariants are release blockers, not optional enhancements:

1. No model receives raw provider credentials, database passwords, private keys or signing authority.
2. No agent has ambient filesystem, network, database or wallet access.
3. Every tool call passes runtime authorization and input validation.
4. Capability grants are controlled by the trusted host and cannot be expanded by agent output.
5. Sensitive actions require an external approval record bound to exact arguments and scope.
6. Tenant and user isolation is enforced by the host/data layer, not prompt instructions.
7. Model output, tool output and memory content are untrusted.
8. Execution budgets are enforced even when a provider hangs or repeatedly requests tools.
9. Logs redact secrets and avoid storing unnecessary personal or sensitive data.
10. Failure, timeout, cancellation and approval rejection fail closed.

## 9. Implementation sequence

### Agent milestone 1 — Language contracts

- Define AST nodes and grammar for agent declarations and tool contracts.
- Add static checks for duplicate declarations, unknown tool references, type mismatches and invalid limits.
- Add diagnostics with source locations.
- No model calls or tool execution yet.

### Agent milestone 2 — Capability and host binding contracts

- Define capability identifiers and the host-provided grant interface.
- Validate agent-declared permissions against host policy.
- Add mock host adapters and negative authorization tests.
- Prove that an agent cannot self-grant or widen permissions.

### Agent milestone 3 — Bounded execution runtime

- Add lifecycle state machine, cancellation and deterministic budgets.
- Add typed tool dispatch with input/output validation.
- Add structured traces and redaction.
- Test timeouts, repeated calls, malformed model output and tool failures.

### Agent milestone 4 — Provider-independent model adapter

- Add a provider-neutral model profile interface.
- Keep credentials in server-side host configuration.
- Normalize structured outputs and tool-call requests.
- Add mock-provider contract tests before live provider integration.

### Agent milestone 5 — Approval and scoped memory

- Add immutable, expiring approval records and reauthorization at execution.
- Add turn/session memory first; add durable user memory only with explicit retention and deletion controls.
- Test replay, argument tampering, expiry, cross-tenant access and revoked permissions.

## 10. Required conformance tests

Every implementation milestone must include positive and adversarial tests. At minimum:

- Unknown or duplicate agent/tool declarations are rejected.
- Invalid input and output types fail compilation or runtime validation at the correct boundary.
- Undeclared tool calls are rejected.
- Declared but ungranted capabilities are rejected.
- A tool call cannot cross tenant or user scope.
- Model output cannot add permissions or invoke unregistered tools.
- Approval for one argument set cannot authorize a modified argument set.
- Expired, replayed or revoked approvals fail.
- Provider secrets never appear in browser bundles, model-visible tool payloads or audit logs.
- Timeouts and cancellation stop subsequent tool execution.
- Tool errors are surfaced as typed failures and do not silently become successful results.
- Retrieved memory and tool output cannot override runtime policy.
- Repeated calls cannot exceed configured step or resource budgets.

## 11. Explicit non-goals for the first release

- Autonomous agents with unrestricted access to application resources.
- Arbitrary code execution generated by a model.
- Agents that hold wallet keys, sign transactions or independently authorize transfers.
- Unbounded long-running background agents.
- Automatic cross-agent delegation or permission inheritance.
- A Vundeka-hosted model service or credential vault.
- Durable memory without defined ownership, retention, export and deletion semantics.

## 12. Open design decisions before implementation

The next parser/runtime RFC must settle:
- Exact declaration grammar and whether tool contracts are top-level declarations or nested declarations.
- Whether capabilities are strings or a dedicated nominal type.
- How the compiler represents async agent invocation, streaming and cancellation.
- How host bindings are configured in the project manifest.
- Whether approval is a host service interface or a built-in runtime contract.
- How type declarations are shared across app, backend and agent modules.

These decisions should be resolved against the current compiler AST, async design and host integration model before code is written.

## Acceptance criterion

The first agent-language release is successful only when developers can declare an agent and typed tools, the compiler checks the contracts, and a test host proves that the agent cannot execute an unregistered or unauthorized operation. A model response alone must never be sufficient to cause a privileged side effect.
