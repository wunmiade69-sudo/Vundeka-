# Vundeka Registry API Contract — v1

**Status:** Proposed API contract; no live endpoint is deployed.  
**Base path:** `/v1`  
**OpenAPI:** [openapi.v1.json](registry/openapi.v1.json)

## Identity

Package reads use two separate path segments: `/packages/{namespace}/{package}`. Clients must not pass `@namespace/package` as one encoded path parameter. Namespace and package names are canonical lowercase ASCII identifiers. Versions use exact SemVer strings; range resolution is a separate package-manager operation.

## Read API

| Method and path | Purpose |
|---|---|
| `GET /packages/{namespace}/{package}` | Canonical package summary and latest available version |
| `GET /packages/{namespace}/{package}/versions` | Paginated version list |
| `GET /packages/{namespace}/{package}/versions/{version}` | Immutable exact-version metadata |
| `GET /search?q=...` | Search published package metadata |
| `GET /artifacts/sha256/{digest}` | Download exact artifact bytes after metadata verification |

Public reads are cacheable where safe. Mutable package summaries and search results have bounded cache lifetimes; immutable version metadata and digest-addressed artifact responses may use long-lived immutable caching. Yanked versions remain addressable for audit but are not eligible for new resolution by default.

## Publish API

| Method and path | Purpose |
|---|---|
| `POST /publishers/{namespace}/packages/{package}/versions` | Reserve an unused version and create an upload session |
| `GET /uploads/{uploadId}` | Read upload/validation operation status |
| `POST /uploads/{uploadId}/complete` | Complete the upload and enqueue validation |

Publish requests require a short-lived bearer token with the exact namespace/package publishing scope and an `Idempotency-Key`. Upload URLs are short-lived, single-use HTTPS capabilities for quarantine storage; they are not bearer credentials for the registry API. Completion returns `202 Accepted`. A client must poll the upload resource until the operation is published or rejected.

## Response and error rules

Errors use a stable envelope: `code`, human-readable `message`, `requestId` and optional field-level `details`. Never include credentials, signed URLs, secret values, absolute filesystem paths, stack traces or raw archive-parser errors. Relevant statuses include 400 malformed request, 401 unauthenticated, 403 unauthorized, 404 unknown resource, 409 immutable-version/idempotency conflict, 413 request too large, 415 unsupported media type, 422 policy/schema rejection, 429 rate limited, and 5xx transient service failures.

## Required invariants

- Published version metadata is immutable except for separately audited lifecycle status and advisory fields.
- Artifact digest and byte length refer to the uploaded archive bytes, not a rewritten extraction.
- Every artifact download is checked against the digest in exact-version metadata by the client.
- Upload completion is idempotent and does not mean publication succeeded.
- Registry API credentials are never placed in browser bundles or package source.
- The compiler never fetches package content.
