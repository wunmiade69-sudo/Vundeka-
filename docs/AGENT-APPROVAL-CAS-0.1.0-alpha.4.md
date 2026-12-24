# Agent approval compare-and-set hardening — 0.1.0-alpha.4

Approval is an authorization state transition, not a read followed by an unconditional write.

The host first loads a pending request and validates the approver's tenant scope, requester identity, status and expiry. It then passes a snapshot of the request into the approval-store transition: tenant, requester, agent, tool, capability, resource type/id and the SHA-256 digest of normalized arguments.

The PostgreSQL adapter performs one conditional `UPDATE` that matches every snapshot field, requires the row to remain pending, rejects self-approval, and checks expiry against the approval timestamp. If any request identity or action field changes after the initial read, the update affects no row and the host returns `approval_state_conflict`.

The consume transition remains a separate atomic compare-and-set from approved to consumed. It independently checks the same action identity and digest, as well as current expiry. The runtime reloads current grants on every retry before tool dispatch.

## Tests

- Host-level tests simulate a tenant or action-digest mutation between lookup and approval.
- PostgreSQL adapter tests assert every identity/action field appears in the conditional update.
- Negative cases verify that altered tenant, requester, agent, tool, capability, resource or argument digest return a conflict.

This change hardens the approval adapter contract. It does not constitute a production deployment, prove database-role isolation, or replace live PostgreSQL concurrency tests and operational backup/failover validation.
