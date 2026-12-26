# Vundeka Registry Infrastructure — 0.8.6

This package supplies production-oriented adapter boundaries. It is not a deployment by itself.

## PostgreSQL migrations and metadata repository
Use a dedicated migration role with DDL privileges. The runner takes a PostgreSQL advisory lock, applies each migration transactionally, stores SHA-256 checksums, rejects edits to applied migrations, and always releases its connection. Back up before applying migrations. Migrations must be numbered, append-only, and safe to run transactionally. Load the append-only SQL files with `loadMigrations()` and apply them using `runMigrations(pool, migrations)`; the loader rejects symlinks, unsafe names and oversized files, while the runner verifies checksums and refuses removed or modified applied migrations. Apply `migrations/0001_registry_core.sql` to create upload reservations and immutable package-version metadata. `postgres-repository.mjs` uses row locks and conditional state transitions for idempotent reservation, validation, rejection and publication. The service relies on the database enforcing unique package coordinates and publisher idempotency keys. The adapter still needs real PostgreSQL concurrency/failover tests and an operational migration/backup drill before production.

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


## Service assembly

`registry-service.mjs` composes the PostgreSQL repository, private content-addressed object store, shared Redis rate limiter, scoped publisher authenticator, trusted Ed25519 key set and isolated archive validator. Publication verifies the exact archive digest and provenance before storage; downloads verify the stored bytes and signed provenance again. The service is an injectable application layer; a production HTTP deployment, quarantine upload endpoint and KMS/HSM key lifecycle are separate operational integrations.


## Archive validator assembly

Use `createOciArtifactValidator()` from `oci-validator.mjs` as the registry service's `validateArtifact` adapter. It stages the bounded archive without extracting it on the host, invokes a digest-pinned container with no network, read-only root filesystem, dropped capabilities, no-new-privileges, a non-root UID, CPU/memory/PID limits and bounded temporary storage, then removes the staging directory on success or failure. The validator image itself must be built, signed, scanned and pinned by digest. The service must not publish unless the isolated validator exits successfully.

## OCI source snapshot output

Browser IDE package downloads may opt into `createOciSourceSnapshotUnpacker()`, a separate source-returning adapter. It requires a digest-pinned image implementing the versioned `vundeka-package-snapshotter` command; do not point it at the existing validation-only image. The snapshotter runs with the same no-network, read-only-root, non-root and resource constraints, but writes its one JSON manifest to a tmpfs whose maximum size is set by the host. After the container exits, the host copies only that manifest, verifies it is a bounded regular file without symlinks/hard links, validates UTF-8 JSON, checks every path and applies per-file, aggregate-byte and file-count budgets. The temporary container and host staging directory are removed in finally paths.

The snapshotter must parse the archive as untrusted data. It must reject links, devices, FIFOs, sparse files, absolute or traversal paths, duplicate normalized paths, invalid headers, invalid UTF-8 and resource-limit overages. It must never execute package code or lifecycle scripts. It must emit only the [versioned source snapshot schema](../docs/registry/schemas/source-snapshot.schema.json). The host verifies package manifests, exact coordinates, exports and source integrity again after receiving the snapshot.

The repository includes the host adapter and its tests, but **does not yet include the snapshotter executable or a published image**. Source extraction must not be enabled in production until the separate image is built, tested with hostile archives, vulnerability-scanned, signed and pinned by digest. The existing `createOciArtifactValidator()` remains the publication validation adapter and continues to return validation status only.


## HTTP edge requirements

`createRegistryHttpHandler()` requires both a shared rate-limiter adapter and a trusted `clientAddress(request)` resolver. The resolver must read the peer address from the hosting platform's authenticated request metadata; do not trust arbitrary `X-Forwarded-For` values supplied by clients. The handler hashes the resolved address into a bounded Redis rate-limit key and limits all API routes, including public search and downloads. Publisher-scoped write limits are enforced separately by the service.


## Immutable version records and reservation expiry

The core migration uses a partial unique index for active reservations and published package coordinates. Expired, unstarted reservations are transitioned to `expired` before a coordinate can be reserved again; validation already in progress can retry only with the same completion fingerprint. Published version rows have a database trigger that rejects UPDATE and DELETE. If yanking or deprecation is added, implement it as a separate append-only status/audit overlay rather than mutating the signed metadata or artifact digest.


## Object-store configuration

`S3ArtifactStore` writes only digest-derived keys with conditional create (`If-None-Match: *`), the registry's exact source-package media type and server-side encryption. AES-256 is the safe default; selecting `aws:kms` requires an explicit KMS key ID. Reuse of an existing key verifies digest metadata, byte length, media type and encryption headers. The deployment must still enforce bucket-level public-access blocking, TLS-only access, least-privilege IAM, versioning/retention and KMS key rotation outside this adapter.
