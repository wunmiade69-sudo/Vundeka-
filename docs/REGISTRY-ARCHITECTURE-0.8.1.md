# Vundeka Registry Architecture — 0.8.1

**Status:** Architecture proposal and contract baseline  
**Scope:** Registry architecture only; no hosted service is delivered by this milestone.

## 1. Design goals

The registry will provide a trusted distribution channel for versioned Vundeka source packages. It must support package discovery, immutable releases, authenticated publishing, reproducible installation and verifiable artifact integrity without giving package code execution privileges.

The existing 0.8.0 local package manager remains valid and unchanged in behaviour. Local `file:` dependencies continue to work offline. Registry access belongs in the CLI/package-manager layer; the compiler must never perform network requests.

## 2. System boundaries

The future deployment is separated into the following services:

1. **Registry API** — package metadata, version listings, search, publisher authorization and upload-session orchestration.
2. **Identity and namespace service** — publisher identity, namespace ownership, membership, roles and scoped credentials.
3. **Artifact ingress** — issues short-lived, single-use upload URLs to private quarantine storage.
4. **Validation workers** — process untrusted archives in isolated, resource-bounded sandboxes. They parse and validate; they never run package code, build scripts or lifecycle hooks.
5. **Metadata database** — package namespace, immutable version records, status, ownership, audit events and artifact digests.
6. **Immutable artifact store** — content-addressed objects, separate from mutable metadata and public read APIs.
7. **Search index/CDN** — derived discovery data and cacheable public reads. Neither is the source of truth.

A successful publish is an atomic metadata transition after validation and durable artifact storage. Until then, the version remains unavailable to normal installs.

## 3. Package identity and format

Public package names use two path-safe segments: `@namespace/package`. Namespace and package segments are lowercase ASCII and must match the documented identifier grammar. The API receives namespace and package as separate path parameters; clients must not encode a slash into a single parameter.

A published package is a Vundeka source package with a validated manifest, explicit export map, semantic version and source files. Version records identify:
- package name and exact semantic version;
- registry format and package type;
- explicit `.` and subpath export targets;
- runtime/compiler compatibility constraints;
- artifact media type, byte length and SHA-256 digest;
- SRI digest (`sha256-<base64>`);
- publication timestamp and publisher identity;
- lifecycle status and immutable record revision.

Published versions are immutable. A correction requires a new version. The public digest addresses the exact artifact bytes; the registry must not rewrite or repack an artifact after computing its digest.

## 4. Publishing lifecycle

1. The publisher obtains a short-lived credential with the required namespace and package scopes.
2. The API authorizes the namespace/package relationship and reserves an unused semantic version. The reservation is time-limited and idempotency-key protected.
3. The API returns an upload ID and a short-lived, single-use HTTPS upload URL. Upload credentials are distinct from registry API credentials.
4. The client uploads the archive to quarantine storage using the exact declared size and supported media type.
5. The client completes the upload. The API returns `202 Accepted` and a validation operation identifier.
6. A worker verifies archive structure, limits, manifest, export map, file types, secrets policy, digest and package policy.
7. The worker writes a validated artifact to immutable storage and atomically publishes the metadata record. Failures are recorded without exposing internal file paths or secret values.
8. The publisher can poll the operation; public metadata and download endpoints expose only successfully published versions.

Version reservation, upload completion and publish processing must be idempotent. An upload URL cannot be reused, and a failed or expired reservation cannot silently publish.

## 5. Archive and worker security

The archive parser treats every archive as hostile input. It must reject:
- absolute paths, traversal components, backslashes used as alternate separators and paths escaping the extraction root;
- symbolic links, hard links, device nodes, FIFOs, duplicate entries and case-folding or Unicode-normalization collisions;
- encrypted archives, unsupported compression or file types, malformed headers and nested archives;
- excessive compressed/uncompressed size, file count, path depth, compression ratio, CPU time or memory use;
- secret environment files, private keys, credentials, `.git`, `node_modules`, caches and generated output;
- manifests with lifecycle scripts, undeclared executable entry points, invalid export targets or unsupported package types.

Validation uses a fresh sandbox, no network access, no credentials, a read-only tool image, strict quotas and a disposable filesystem. No package code is executed. The worker validates the extracted tree, computes the artifact digest from the originally uploaded bytes, and records the accepted archive bytes unchanged.

## 6. Authorization and namespace governance

Public metadata reads may be anonymous and rate-limited. Publishing, package ownership changes, namespace administration and moderation actions require authenticated credentials and server-side authorization.

Credentials are short-lived and scoped. Browser-exposed Vundeka configuration must never contain publisher tokens. Namespace owners can grant least-privilege maintainer and publisher roles, revoke memberships and rotate credentials. Every ownership, membership, publish, deprecate and yank action is audited.

Namespace claiming, transfers, account recovery, dispute resolution, malware reports and abuse handling are launch-critical operational policies, not just database fields.

## 7. Installation and lockfile boundary

A future registry-aware package manager will:
- resolve a declared range to an exact version before changing installed files;
- write exact package name, version, registry identity, artifact digest and export metadata into a new lockfile format;
- download only the digest-pinned artifact;
- verify SHA-256/SRI before parsing or installing it;
- validate archive structure again on the client;
- stage installation and replace the installed tree atomically;
- fail closed on missing, revoked, mismatched or unverifiable artifacts.

This requires a separate lockfile v2 migration. Lockfile v1 and local `file:` dependencies remain supported; no remote resolution is implicitly added to 0.8.0.

## 8. Version lifecycle

A published version may be `available`, `deprecated` or `yanked`. Deprecation communicates a migration warning but does not delete an artifact. Yanking prevents new installs by default while preserving metadata and integrity records for existing lockfiles and audit. Emergency security removal requires a documented override policy and audit event. Routine permanent deletion is not supported.

## 9. Trust, signatures and provenance

SHA-256 proves that downloaded bytes match the digest in trusted metadata; it does not independently prove who authored the package. A production registry must add signed publisher attestations, verified namespace identity and independent build/provenance attestations before claiming publisher authenticity. Signature algorithms, key rotation, revocation and trust-root distribution require a separate reviewed design.

## 10. Operational and release gates

Before public launch: threat model review; archive-parser fuzzing; upload and download abuse controls; rate limits and quotas; backups and restore drills; immutable object retention; audit retention; key rotation; incident response; vulnerability reporting; moderation workflow; dependency-confusion protections; service monitoring; disaster recovery; privacy and terms review; and an external security assessment.

**Not implemented here:** hosted API, identity service, publisher accounts, upload endpoints, worker fleet, object storage, signed attestations, public search deployment, remote download/install, lockfile v2 or registry domain. This document establishes the architecture to implement and review those components in later milestones.
