# Vundeka Registry Infrastructure — 0.8.6

This package supplies production-oriented adapter boundaries. It is not a deployment by itself.

## PostgreSQL migrations
Use a dedicated migration role with DDL privileges. The runner takes a PostgreSQL advisory lock, applies each migration transactionally, stores SHA-256 checksums, rejects edits to applied migrations, and always releases its connection. Back up before applying migrations. Migrations must be numbered, append-only, and safe to run transactionally.

## Shared rate limiting
Use one Redis deployment shared by every API replica. The limiter performs an atomic fixed-window increment and TTL assignment. For authentication, publishing, upload reservation, and completion endpoints, Redis failure must fail closed at the HTTP boundary; do not silently fall back to a process-local counter. Configure Redis authentication, TLS, network isolation, eviction policy, and persistence according to operational requirements.

## S3-compatible artifact storage
Use a private bucket with public access blocked, encryption at rest, versioning, lifecycle policies, and least-privilege credentials. The adapter uses content-addressed keys and conditional creation; configure the object store to honor conditional writes. The SDK client and credentials must be created server-side. Validate the uploaded digest before calling this adapter. Do not grant browser clients bucket credentials.

## OCI package validation
The runner requires a validator image pinned by digest and applies no-network, read-only-root, non-root, dropped-capability, no-new-privileges, PID, memory, CPU, and temporary-filesystem restrictions. Mount only a read-only input directory and a dedicated output directory. Never mount the Docker socket into the validator. The Docker daemon/host remains a privileged trust boundary; production deployments should use a dedicated worker host or a stronger runtime such as gVisor/Kata, apply seccomp/AppArmor policy, rotate hosts, and monitor resource use. The caller must enforce archive size and wall-clock limits before/around dispatch.

## Operational gates
Do not expose the registry publicly until real PostgreSQL and Redis integration tests, object-store integration tests, backup/restore drills, sandbox escape review, vulnerability scanning, and production monitoring are complete. The existing 0.8.4 child-process validator and single-host filesystem adapter are not production substitutes.

## Signed build provenance

The adjacent `provenance.mjs` module implements canonical Ed25519 attestation signing and verification primitives. It binds a package coordinate and immutable SHA-256 digest to a builder, build invocation and declared materials. Verification requires an independently provisioned trusted-key map and can enforce the expected artifact subject and age policy.

This does **not** yet make registry publish or download provenance-enforced. The HTTP service must integrate the verifier after independently hashing uploaded/downloaded bytes, persist attestations immutably, require signatures for configured namespaces, and manage signing keys through a KMS/HSM-backed rotation and revocation process. Until those integrations and real storage/API end-to-end tests exist, provenance remains an opt-in infrastructure primitive and the public registry remains alpha.
