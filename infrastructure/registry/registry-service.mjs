import { createHash } from 'node:crypto';
import { verifyProvenance } from './provenance.mjs';

const DIGEST = /^[a-f0-9]{64}$/;
const IDENTIFIER = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024;

async function collectArtifactBody(value, maxBytes) {
  if (value instanceof Uint8Array) return value;
  const body = value?.body ?? value?.Body;
  if (body instanceof Uint8Array) return body;
  if (!body || typeof body[Symbol.asyncIterator] !== 'function') return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    if (!(chunk instanceof Uint8Array)) return null;
    size += chunk.byteLength;
    if (size > maxBytes) fail(502, 'artifact_integrity_failure', 'Stored artifact exceeds its declared size.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, size);
}

export class RegistryServiceError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'RegistryServiceError';
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code, message) => { throw new RegistryServiceError(status, code, message); };
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
  Reflect.ownKeys(value).every(key => typeof key === 'string' &&
    Object.prototype.hasOwnProperty.call(Object.getOwnPropertyDescriptor(value, key) || {}, 'value'));

function isStringArray(value, maximum = 256) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum) return false;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !text(descriptor.value, 256)) return false;
  }
  return true;
}
const text = (value, max = 512) => typeof value === 'string' && value.length > 0 &&
  value.trim() === value && value.length <= max;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const integrity = digest => 'sha256-' + Buffer.from(digest, 'hex').toString('base64');

function freezeJson(value) {
  if (Array.isArray(value)) {
    for (const item of value) freezeJson(item);
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) freezeJson(value[key]);
  }
  return value && typeof value === 'object' ? Object.freeze(value) : value;
}

function immutableEnvelope(value) {
  return freezeJson(JSON.parse(JSON.stringify(value)));
}

function validateCoordinates(namespace, packageName, version) {
  if (!IDENTIFIER.test(namespace) || namespace.length < 3 ||
      !IDENTIFIER.test(packageName) || !VERSION.test(version)) {
    fail(400, 'invalid_package_coordinate', 'Package namespace, name or exact SemVer version is invalid.');
  }
}

function validateManifest(manifest) {
  if (!isRecord(manifest)) fail(422, 'invalid_manifest', 'A plain package manifest is required.');
  const allowed = new Set(['name', 'version', 'description', 'license', 'exports', 'dependencies', 'engines']);
  if (Object.keys(manifest).some(key => !allowed.has(key))) fail(422, 'invalid_manifest', 'The package manifest contains unsupported fields.');
  if (manifest.description !== undefined && !text(manifest.description, 2048)) fail(422, 'invalid_manifest', 'Manifest description is invalid.');
  if (manifest.license !== undefined && !text(manifest.license, 128)) fail(422, 'invalid_manifest', 'Manifest license is invalid.');
  if (!isRecord(manifest.exports) || Object.keys(manifest.exports).length < 1 || Object.keys(manifest.exports).length > 64) {
    fail(422, 'invalid_manifest', 'Manifest must declare between 1 and 64 source exports.');
  }
  for (const [key, target] of Object.entries(manifest.exports)) {
    const keySegments = key === '.' ? [] : key.slice(2).split('/');
    if (!/^(?:\.|\.\/[a-z0-9][a-z0-9._/-]*)$/.test(key) ||
        keySegments.some(part => part === '' || part === '.' || part === '..') ||
        typeof target !== 'string' || target.startsWith('/') || target.includes('\\') ||
        target.replace(/^\.\//, '').split('/').some(part => part === '..' || part === '.') ||
        !/^(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+\.(?:vdk|paxi)$/.test(target)) {
      fail(422, 'invalid_manifest', 'Manifest exports must resolve to safe relative .vdk or .paxi source files.');
    }
  }
  if (manifest.dependencies !== undefined && !isRecord(manifest.dependencies)) fail(422, 'invalid_manifest', 'Manifest dependencies must be an object.');
  return Object.freeze({ ...manifest, exports: Object.freeze({ ...manifest.exports }) });
}

function assertBytes(value, maxBytes) {
  if (!(value instanceof Uint8Array) || value.byteLength < 1 || value.byteLength > maxBytes) {
    fail(value instanceof Uint8Array && value.byteLength > maxBytes ? 413 : 400,
      value instanceof Uint8Array && value.byteLength > maxBytes ? 'artifact_too_large' : 'invalid_artifact',
      'Artifact must be a non-empty byte array within the configured size limit.');
  }
  return value;
}

function requirePorts(ports) {
  const required = {
    repository: ['reserveVersion', 'getUpload', 'markValidating', 'markRejected', 'publishVersion', 'getVersionByDigest', 'getVersion'],
    objectStore: ['putImmutable', 'get'],
    authenticatePublisher: null,
    rateLimiter: ['consume'],
    validateArtifact: null
  };
  for (const [name, methods] of Object.entries(required)) {
    if (!ports[name] || (methods && methods.some(method => typeof ports[name][method] !== 'function')) ||
        (!methods && typeof ports[name] !== 'function')) {
      throw new TypeError('Registry service requires a valid ' + name + ' adapter.');
    }
  }
}

function authorizeScope(principal, namespace, packageName) {
  if (!isRecord(principal) || !text(principal.subjectId, 256) ||
      !isStringArray(principal.scopes) ||
      !principal.scopes.includes('package:publish:' + namespace + '/' + packageName)) {
    fail(403, 'publisher_scope_required', 'Publisher is not authorized for this exact package scope.');
  }
  return principal;
}

export function createRegistryService(ports) {
  if (!isRecord(ports)) throw new TypeError('Registry service adapters are required.');
  requirePorts(ports);
  const {
    repository, objectStore, authenticatePublisher, rateLimiter,
    validateArtifact, trustedKeys, provenancePolicy = {}, maxArtifactBytes = MAX_ARTIFACT_BYTES,
    now = () => Date.now()
  } = ports;
  if (!Number.isSafeInteger(maxArtifactBytes) || maxArtifactBytes < 1 || maxArtifactBytes > MAX_ARTIFACT_BYTES) {
    throw new RangeError('maxArtifactBytes must be between 1 and 50 MiB.');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function.');

  async function publisher(token, namespace, packageName) {
    if (!text(token, 8192)) fail(401, 'unauthenticated', 'A valid publisher bearer token is required.');
    const principal = await authenticatePublisher(token);
    if (!isRecord(principal)) fail(401, 'unauthenticated', 'Publisher authentication failed.');
    return authorizeScope(principal, namespace, packageName);
  }

  async function rateLimit(key, limit, windowMs) {
    const safeKey = 'service:' + createHash('sha256').update(String(key)).digest('hex');
    const result = await rateLimiter.consume(safeKey, { limit, windowMs });
    if (!result?.allowed) fail(429, 'rate_limited', 'Registry publishing rate limit exceeded.');
  }

  return Object.freeze({
    async reservePublish({ token, namespace, packageName, version, idempotencyKey, manifest, artifactSize }) {
      validateCoordinates(namespace, packageName, version);
      if (!text(idempotencyKey, 128) || idempotencyKey.length < 16) fail(400, 'invalid_idempotency_key', 'A 16–128 character Idempotency-Key is required.');
      if (!Number.isSafeInteger(artifactSize) || artifactSize < 1 || artifactSize > maxArtifactBytes) fail(413, 'invalid_artifact_size', 'Artifact size is outside the supported limit.');
      const principal = await publisher(token, namespace, packageName);
      await rateLimit('publish:' + principal.subjectId, 20, 60 * 60 * 1000);
      const safeManifest = validateManifest(manifest);
      if (safeManifest.name !== '@' + namespace + '/' + packageName || safeManifest.version !== version) {
        fail(422, 'manifest_coordinate_mismatch', 'Manifest name and version must match the reserved package coordinate.');
      }
      try {
        return await repository.reserveVersion({
          namespace, packageName, version, manifest: safeManifest, artifactSize,
          publisherId: principal.subjectId, idempotencyKey,
          expiresAt: new Date(now() + 30 * 60 * 1000).toISOString()
        });
      } catch (error) {
        if (error?.code === 'REGISTRY_CONFLICT') fail(409, 'version_conflict', 'Package version or reservation idempotency key conflicts with an existing record.');
        throw error;
      }
    },

    async completePublish({ token, uploadId, idempotencyKey, artifact, provenance }) {
      if (!text(uploadId, 128) || !text(idempotencyKey, 128) || idempotencyKey.length < 16) {
        fail(400, 'invalid_completion_request', 'Upload ID and idempotency key are required.');
      }
      const reservation = await repository.getUpload(uploadId);
      if (!reservation) fail(404, 'upload_not_found', 'Upload reservation was not found.');
      validateCoordinates(reservation.namespace, reservation.packageName, reservation.version);
      const principal = await publisher(token, reservation.namespace, reservation.packageName);
      if (reservation.publisherId !== principal.subjectId) fail(403, 'upload_owner_mismatch', 'Upload belongs to another publisher.');
      if (reservation.status === 'expired' ||
          (reservation.status === 'reserved' && Date.parse(reservation.expiresAt) <= now())) {
        fail(410, 'upload_expired', 'Upload reservation has expired.');
      }
      const bytes = new Uint8Array(assertBytes(artifact, maxArtifactBytes));
      if (bytes.byteLength !== reservation.artifactSize) fail(422, 'artifact_size_mismatch', 'Uploaded artifact size does not match the reservation.');
      const digest = sha256(bytes);
      if (reservation.status === 'published') {
        if (reservation.completion?.idempotencyKey !== idempotencyKey ||
            reservation.completion?.digest !== digest) {
          fail(409, 'completion_conflict', 'Published upload retries must match the original idempotency key and artifact digest.');
        }
        return reservation.result;
      }
      if (reservation.status !== 'reserved' && reservation.status !== 'validating') fail(409, 'upload_not_completable', 'Upload is not in a completable state.');
      const subject = { name: '@' + reservation.namespace + '/' + reservation.packageName, version: reservation.version, sha256: digest };
      if (reservation.status === 'validating' &&
          (reservation.completion?.idempotencyKey !== idempotencyKey || reservation.completion?.digest !== digest)) {
        fail(409, 'completion_conflict', 'An upload completion is already being processed with different content or an idempotency key.');
      }
      const verified = verifyProvenance(provenance, {
        trustedKeys, expectedSubject: subject, now: now(),
        maxAgeMs: provenancePolicy.maxAgeMs ?? 24 * 60 * 60 * 1000,
        allowedClockSkewMs: provenancePolicy.allowedClockSkewMs ?? 5 * 60 * 1000
      });
      if (!verified.valid) fail(422, 'provenance_rejected', 'Artifact provenance could not be verified: ' + verified.reason + '.');
      await rateLimit('complete:' + principal.subjectId, 60, 60 * 60 * 1000);
      try {
        await repository.markValidating(uploadId, { idempotencyKey, digest, provenanceKeyId: verified.keyId });
      } catch (error) {
        if (error?.code === 'REGISTRY_CONFLICT') fail(409, 'completion_conflict', 'Upload state conflicts with the requested completion.');
        throw error;
      }
      try {
        await validateArtifact(bytes, {
          namespace: reservation.namespace, packageName: reservation.packageName, version: reservation.version
        });
      } catch (error) {
        if (error?.validatorCode !== 'VALIDATION_REJECTED') {
          fail(503, 'validator_unavailable', 'Isolated package validation is temporarily unavailable; retry with the same completion key.');
        }
        await repository.markRejected(uploadId, { code: 'validation_failed' }).catch(() => {});
        fail(422, 'validation_failed', 'Artifact archive validation failed or exceeded validator resource limits.');
      }

      try {
        await objectStore.putImmutable(digest, bytes, bytes.byteLength);
      } catch {
        // Keep the upload in validating state. A retry with the same digest and
        // idempotency key is safe because storage uses conditional immutable writes.
        fail(503, 'artifact_storage_unavailable', 'Artifact storage is temporarily unavailable.');
      }

      const signedEnvelope = immutableEnvelope(provenance);
      const metadata = Object.freeze({
        name: subject.name,
        version: reservation.version,
        format: 1,
        type: 'source',
        exports: reservation.manifest.exports,
        artifact: Object.freeze({
          mediaType: 'application/vnd.vundeka.source-package+tar',
          sha256: digest, integrity: integrity(digest), size: bytes.byteLength
        }),
        provenance: Object.freeze({ keyId: verified.keyId, builderId: verified.builderId, envelope: signedEnvelope }),
        publisher: Object.freeze({ id: principal.subjectId, namespace: reservation.namespace }),
        status: 'available',
        publishedAt: new Date(now()).toISOString()
      });
      try {
        return await repository.publishVersion({
          uploadId, namespace: reservation.namespace, packageName: reservation.packageName,
          version: reservation.version, publisherId: principal.subjectId, metadata,
          provenance: signedEnvelope, idempotencyKey
        });
      } catch (error) {
        if (error?.code === 'REGISTRY_CONFLICT') fail(409, 'publication_conflict', 'Package version publication conflicts with an existing immutable record.');
        // Do not reject or unlock a version after a transient metadata-store
        // failure. The repository must make this commit idempotent by upload ID.
        fail(503, 'publication_store_unavailable', 'Package metadata storage is temporarily unavailable.');
      }
    },

    async downloadArtifact({ digest }) {
      if (typeof digest !== 'string' || !DIGEST.test(digest)) fail(400, 'invalid_digest', 'A lowercase SHA-256 digest is required.');
      const metadata = await repository.getVersionByDigest(digest);
      if (!metadata || !metadata.artifact || metadata.artifact.sha256 !== digest) fail(404, 'artifact_not_found', 'Artifact was not found.');
      if (metadata.status === 'yanked') fail(404, 'artifact_not_found', 'Artifact is not available for download.');
      const provenance = verifyProvenance(metadata.provenance?.envelope, {
        trustedKeys,
        expectedSubject: { name: metadata.name, version: metadata.version, sha256: digest },
        now: now(),
        maxAgeMs: null,
        allowedClockSkewMs: provenancePolicy.allowedClockSkewMs ?? 5 * 60 * 1000
      });
      if (!provenance.valid || provenance.keyId !== metadata.provenance?.keyId ||
          provenance.builderId !== metadata.provenance?.builderId) {
        fail(502, 'provenance_integrity_failure', 'Stored package provenance failed signature or trust verification.');
      }
      const result = await objectStore.get(digest);
      const bytes = await collectArtifactBody(result, Math.min(maxArtifactBytes, metadata.artifact.size));
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== metadata.artifact.size ||
          sha256(bytes) !== digest) {
        fail(502, 'artifact_integrity_failure', 'Stored artifact failed digest or size verification.');
      }
      return Object.freeze({ bytes: new Uint8Array(bytes), metadata: Object.freeze({ ...metadata }) });
    },

    async getUploadStatus({ token, uploadId }) {
      if (!text(uploadId, 128)) fail(400, 'invalid_upload_id', 'A valid upload ID is required.');
      const reservation = await repository.getUpload(uploadId);
      if (!reservation) fail(404, 'upload_not_found', 'Upload reservation was not found.');
      const principal = await publisher(token, reservation.namespace, reservation.packageName);
      if (reservation.publisherId !== principal.subjectId) fail(403, 'upload_owner_mismatch', 'Upload belongs to another publisher.');
      const expired = reservation.status === 'reserved' && Date.parse(reservation.expiresAt) <= now();
      return Object.freeze({
        uploadId: reservation.id,
        status: expired ? 'expired' : reservation.status,
        expiresAt: reservation.expiresAt,
        rejectionCode: reservation.rejectionCode || null,
        result: reservation.status === 'published' ? reservation.result : null
      });
    },

    async getPackageSummary({ namespace, packageName }) {
      validateCoordinates(namespace, packageName, '0.0.0');
      if (typeof repository.getPackageSummary !== 'function') fail(501, 'read_adapter_unavailable', 'Package summary reads are not configured.');
      const result = await repository.getPackageSummary(namespace, packageName);
      if (!result) fail(404, 'package_not_found', 'Package was not found.');
      return result;
    },

    async listVersions({ namespace, packageName, cursor = null, limit = 25 }) {
      validateCoordinates(namespace, packageName, '0.0.0');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail(400, 'invalid_limit', 'Version page limit must be between 1 and 100.');
      if (cursor !== null && !text(cursor, 256)) fail(400, 'invalid_cursor', 'Version cursor is invalid.');
      if (typeof repository.listVersions !== 'function') fail(501, 'read_adapter_unavailable', 'Version listing is not configured.');
      try { return await repository.listVersions(namespace, packageName, { cursor, limit }); }
      catch (error) {
        if (error instanceof TypeError) fail(400, 'invalid_cursor', 'Version cursor is invalid.');
        throw error;
      }
    },

    async searchPackages({ query, cursor = null, limit = 25 }) {
      if (!text(query, 120)) fail(400, 'invalid_query', 'Search query must contain 1–120 characters.');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail(400, 'invalid_limit', 'Search page limit must be between 1 and 100.');
      if (cursor !== null && !text(cursor, 256)) fail(400, 'invalid_cursor', 'Search cursor is invalid.');
      if (typeof repository.searchPackages !== 'function') fail(501, 'read_adapter_unavailable', 'Package search is not configured.');
      try { return await repository.searchPackages(query, { cursor, limit }); }
      catch (error) {
        if (error instanceof TypeError) fail(400, 'invalid_cursor', 'Search cursor is invalid.');
        throw error;
      }
    },

    async getVersion({ namespace, packageName, version }) {
      validateCoordinates(namespace, packageName, version);
      const metadata = await repository.getVersion(namespace, packageName, version);
      if (!metadata) fail(404, 'version_not_found', 'Package version was not found.');
      return metadata;
    }
  });
}
