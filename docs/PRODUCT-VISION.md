# Vundeka Product Vision

**Status:** Strategic direction and target architecture  
**Product:** Vundeka  
**North star:** An agent-native, unified platform for building intelligent software.

## 1. The problem Vundeka intends to solve

Modern software projects often split their application across separate languages, frameworks, services and operational systems. A team may maintain one model of its data in the frontend, another in the backend, separate integrations for AI providers, and custom security rules around every tool an AI agent can call.

Vundeka aims to reduce this fragmentation. It should give developers one coherent programming model for applications, intelligent agents, backend services and platform-specific interfaces, while retaining the ability to use established runtimes and services where appropriate.

Vundeka is not intended to be another syntax-only alternative to React, Flutter, Next.js or an existing general-purpose language. A different syntax is not a meaningful product advantage by itself.

## 2. Product vision

**Vundeka is an agent-native, unified software platform: one language and ecosystem for building applications, intelligent agents, backends and interfaces across platforms.**

The central differentiator is the integration of these capabilities through shared language semantics, types, contracts, identity and permissions—not merely a collection of unrelated libraries.

Developers should be able to define what an agent is allowed to do, what data it can access, which tools it can invoke, how it is identified, when it needs human approval, and how its actions are audited as part of the software itself.

This is the intended destination, not a claim that all of these capabilities are already implemented.

## 3. The five product pillars

### 3.1 Agent-native programming — the primary differentiator

Intelligent agents should eventually be first-class language and runtime constructs, rather than ordinary functions with an AI API call hidden inside them.

The design should provide explicit, enforceable concepts for:

- Agent identity and lifecycle.
- Declared tools and typed input/output contracts.
- Capability-based permissions and least-privilege access.
- Scoped memory and explicit data boundaries.
- Execution budgets, timeouts, cancellation and resource limits.
- Human approval for sensitive or consequential actions.
- Traceable tool calls, decisions, errors and audit events.
- Provider-independent model selection and configuration.

An agent must not receive ambient access to application secrets, user accounts, databases, wallets, files or network services. Access must be explicitly granted by the application and enforced by the runtime or trusted host. Model output is untrusted input; it is never itself authorization.

### 3.2 One coherent application model

A Vundeka application should share its domain types, validation rules, state contracts and business logic across its user interface, agents and backend boundaries.

The goal is to reduce duplicated schemas and inconsistent validation. The platform should make boundaries explicit rather than pretending that browser, server and native environments have identical security or runtime capabilities.

### 3.3 Unified frontend and backend development

Vundeka should progressively support a consistent development model across:

- Web interfaces and dashboards.
- Backend services and APIs.
- Data access and authentication integrations.
- Agent workflows and tool services.
- Shared domain logic, types and validation.

Node.js, Python and services such as Supabase should remain practical integration targets. The platform should interoperate with existing systems instead of requiring developers to replace their infrastructure.

### 3.4 Multi-platform delivery

The long-term target is to reuse application logic and contracts across web, mobile and desktop, with native capabilities exposed through explicit platform adapters.

Shared code must not erase platform differences. UI, storage, permissions, lifecycle and device APIs should have clear platform-specific interfaces and compile-time or runtime capability checks.

### 3.5 A secure, dependable developer ecosystem

The ecosystem should make it practical to build, test, package, publish and deploy Vundeka applications safely.

Its foundations include:

- Reproducible builds and dependency integrity.
- Trusted package publishing and provenance.
- Capability-aware package and agent permissions.
- Sandboxed execution where appropriate.
- Stable diagnostics, testing and debugging tools.
- Clear compatibility and versioning policies.
- Documentation, examples, editor support and deployment workflows.

## 4. What should make Vundeka meaningfully different

| Existing approach | Vundeka's intended distinction |
|---|---|
| UI framework plus separate AI SDK | Agents are designed as first-class, permissioned program entities. |
| Separate frontend and backend schemas | Shared domain contracts and validation across application boundaries. |
| AI tools with broad application credentials | Explicit capabilities, scoped access, approval gates and auditable execution. |
| Multiple disconnected platform implementations | A shared application model with deliberate platform adapters. |
| Provider-specific AI integrations | A provider-independent agent and model interface with controlled configuration. |

These are product goals to validate through working implementations and developer feedback. Vundeka should not claim superiority merely because it supports a feature also available elsewhere.

## 5. Architecture principles

1. **Secure by construction:** permissions are explicit; no agent or package receives ambient authority.
2. **Types at boundaries:** validate untrusted input at runtime, even when compile-time types exist.
3. **One coherent model, not one giant runtime:** keep compiler, runtimes, adapters and services modular with stable contracts.
4. **Interoperability first:** integrate with Node.js, Python, databases and existing APIs.
5. **Portable core, explicit capabilities:** shared logic is portable; platform-specific capabilities are declared.
6. **Observable execution:** builds, agent actions, tool calls and failures must be inspectable.
7. **Incremental delivery:** each milestone must include examples, tests, documented limitations and compatibility checks.
8. **Honest maturity labels:** distinguish implemented, experimental, planned and unsupported capabilities.

## 6. Roadmap

The sequence below is strategic. Individual milestones must be scoped against the actual repository state before implementation.

### Phase A — Compiler and language foundations

- Complete and harden the static type system, control-flow analysis and runtime boundary validation.
- Improve incremental compilation, diagnostics, source maps and developer tooling.
- Establish stable module, package and compiler interfaces.
- Maintain clean-build equivalence and regression coverage.

### Phase B — Agent-native language and runtime

- Design agent declarations, typed tool contracts and explicit capability manifests.
- Specify identity, lifecycle, memory boundaries and execution context.
- Implement a deterministic permission and authorization layer independent of model output.
- Add execution budgets, cancellation, tracing and audit events.
- Add human approval workflows for sensitive actions.
- Provide provider adapters without giving models direct access to secrets or signing authority.

### Phase C — Unified application runtime

- Connect UI state, shared domain types, backend contracts and agent workflows.
- Establish typed request/response boundaries and runtime validation.
- Define secure data access and authentication adapter contracts.
- Support reliable server rendering, hydration and incremental development workflows.

### Phase D — Multi-platform targets

- Formalize platform capability interfaces.
- Reuse domain logic and contracts across web, mobile and desktop.
- Add native adapters and platform-specific UI/runtime targets incrementally.
- Test platform differences rather than assuming universal behavior.

### Phase E — Ecosystem and production readiness

- Mature package registry trust, provenance and dependency security.
- Deliver editor tooling, debugging, testing and profiling.
- Establish deployment, observability and operational security practices.
- Validate the product with real developers and revise priorities using evidence.

## 7. Non-goals and guardrails

- Do not build a superficial clone of React, Flutter, Next.js or another language.
- Do not make AI agents privileged by default or allow model output to authorize actions.
- Do not force developers to abandon existing backends, databases or deployment platforms.
- Do not promise universal cross-platform compatibility where native behavior differs.
- Do not label a design document or prototype as a production capability.
- Do not expand into every possible feature before the core differentiator is proven.

## 8. How success should be measured

Vundeka's progress should be measured by demonstrable developer outcomes:

- A developer can build an application and its agent workflows using shared, checked contracts.
- An agent can invoke only explicitly granted tools and cannot escalate its own permissions.
- Sensitive operations can require human approval and produce an auditable record.
- The same domain logic can be reused across supported targets without unsafe assumptions.
- Builds are reproducible, dependencies are verifiable and execution limits are testable.
- A new developer can understand, build, test and deploy a useful project from documented examples.

## 9. Current implementation status

This document records the intended product direction. It does not assert that the roadmap is implemented.

The active compiler and frontend runtime remain alpha software. Existing compiler typing, bundling, resource controls, SSR/hydration and incremental compilation are foundations, not proof that the agent-native platform or complete multi-platform system exists. Agent declarations, capability enforcement, agent identity and lifecycle, shared full-stack language semantics, and native mobile/desktop targets must be designed and implemented as separate, tested milestones.

Every future feature should be evaluated against this vision: **does it move Vundeka toward one secure, coherent programming model for applications, agents, backends and interfaces—or is it merely adding another disconnected feature?**
