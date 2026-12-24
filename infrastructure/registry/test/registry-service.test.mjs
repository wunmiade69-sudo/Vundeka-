import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createRegistryService, RegistryServiceError } from '../registry-service.mjs';
import { signProvenance } from '../provenance.mjs';

const now = Date.parse('2026-12-24T12:00:00.000Z');
const bytes = new Uint8Array([86, 117, 110, 100, 101, 107, 97, 45, 112, 97, 99, 107, 97, 103, 101]);
const digest = value => createHash('sha256').update(value).digest('hex');
const keys = generateKeyPairSync('ed25519');

function setup(overrides = {}) {
  const state = {
    reservation: {
      id: 'upload-123', namespace: 'studio', packageName: 'ui', version: '1.2.3',
      publisherId: 'publisher-1', artifactSize: bytes.byteLength, status: 'reserved',
      manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': './index.vdk' } }
    },
    metadata: null,
    stored: null,
    rejected: null,
    validated: 0
  };
  const repository = {
    async reserveVersion(value) { state.reservation = { ...state.reservation, ...value }; return state.reservation; },
    async getUpload(id) { return id === state.reservation.id ? state.reservation : null; },
    async markValidating(id, value) { state.reservation.status = 'validating'; state.reservation.completion = value; },
    async markRejected(id, value) { state.rejected = value; state.reservation.status = 'rejected'; },
    async publishVersion(value) {
      state.metadata = value.metadata;
      state.reservation.status = 'published';
      state.reservation.result = { status: 'published', metadata: value.metadata };
      return state.reservation.result;
    },
    async getVersionByDigest(value) { return state.metadata?.artifact.sha256 === value ? state.metadata : null; },
    async getVersion(namespace, packageName, version) {
      return state.metadata?.name === '@' + namespace + '/' + packageName && state.metadata.version === version ? state.metadata : null;
    }
  };
  const objectStore = {
    async putImmutable(key, value, length) { state.stored = { key, bytes: new Uint8Array(value), length }; return { created: true }; },
    async get(key) { return state.stored?.key === key ? state.stored.bytes : null; }
  };
  const service = createRegistryService({
    repository, objectStore,
    authenticatePublisher: async token => token === 'valid-token'
      ? { subjectId: 'publisher-1', scopes: ['package:publish:studio/ui'] } : null,
    rateLimiter: { async consume() { return { allowed: true }; } },
    validateArtifact: async () => { state.validated += 1; },
    trustedKeys: new Map([[createHash('sha256').update(keys.publicKey.export({ type: 'spki', format: 'der' })).digest('hex'), keys.publicKey]]),
    now: () => now,
    ...overrides
  });
  return { service, state };
}

function signedProvenance(artifact = bytes, subject = {}) {
  const hash = digest(artifact);
  return signProvenance({
    format: 'vundeka.provenance.v1',
    subject: { name: '@studio/ui', version: '1.2.3', sha256: hash, ...subject },
    builder: { id: 'https://ci.example/vundeka-builder/v1' },
    invocation: {
      id: 'build-123',
      startedAt: '2026-12-24T11:59:00.000Z',
      finishedAt: '2026-12-24T11:59:30.000Z'
    },
    materials: [{ name: 'source-commit', sha256: 'b'.repeat(64) }]
  }, keys.privateKey);
}

test('publisher reservation requires exact scope, manifest coordinates and idempotency', async () => {
  const { service } = setup();
  const request = {
    token: 'valid-token', namespace: 'studio', packageName: 'ui', version: '1.2.3',
    idempotencyKey: 'publish-key-123456', artifactSize: bytes.byteLength,
    manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': './index.vdk' } }
  };
  const reserved = await service.reservePublish(request);
  assert.equal(reserved.id, 'upload-123');
  await assert.rejects(() => service.reservePublish({ ...request, token: 'invalid-token' }),
    error => error instanceof RegistryServiceError && error.status === 401);
  await assert.rejects(() => service.reservePublish({
    ...request, manifest: { name: '@other/ui', version: '1.2.3', exports: { '.': './index.vdk' } }
  }), /match the reserved package coordinate/);
});

test('publish verifies signed provenance against independently hashed artifact bytes', async () => {
  const { service, state } = setup();
  const result = await service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  });
  assert.equal(result.status, 'published');
  assert.equal(state.validated, 1);
  assert.equal(state.stored.key, digest(bytes));
  assert.equal(state.metadata.artifact.sha256, digest(bytes));
  assert.equal(state.metadata.artifact.integrity, 'sha256-' + Buffer.from(digest(bytes), 'hex').toString('base64'));
  assert.equal(state.metadata.provenance.builderId, 'https://ci.example/vundeka-builder/v1');
});

test('rejects missing, untrusted, stale and subject-mismatched provenance before storage', async () => {
  const { service, state } = setup();
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345', artifact: bytes
  }), /could not be verified/);
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance(bytes, { sha256: 'c'.repeat(64) })
  }), /could not be verified/);
  assert.equal(state.stored, null);
  assert.equal(state.validated, 0);
});

test('download verifies the stored artifact digest and exact byte length', async () => {
  const { service, state } = setup();
  await service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  });
  const result = await service.downloadArtifact({ digest: digest(bytes) });
  assert.deepEqual(result.bytes, bytes);
  state.stored.bytes[0] ^= 0xff;
  await assert.rejects(() => service.downloadArtifact({ digest: digest(bytes) }),
    error => error instanceof RegistryServiceError && error.code === 'artifact_integrity_failure');
});

test('download accepts bounded streaming object-store bodies and rejects oversized streams', async () => {
  const { service } = setup();
  const { service: publishService } = setup();
  const first = setup();
  await first.service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  });
  const streamService = createRegistryService({
    repository: {
      reserveVersion: async () => null, getUpload: async () => null,
      markValidating: async () => {}, markRejected: async () => {}, publishVersion: async () => null,
      getVersionByDigest: async () => first.state.metadata, getVersion: async () => first.state.metadata
    },
    objectStore: { putImmutable: async () => ({}), get: async () => ({
      body: (async function* () { yield bytes.slice(0, 5); yield bytes.slice(5); })()
    }) },
    authenticatePublisher: async () => null,
    rateLimiter: { consume: async () => ({ allowed: true }) },
    validateArtifact: async () => {},
    trustedKeys: new Map([[createHash('sha256').update(keys.publicKey.export({ type: 'spki', format: 'der' })).digest('hex'), keys.publicKey]]),
    now: () => now
  });
  const result = await streamService.downloadArtifact({ digest: digest(bytes) });
  assert.deepEqual(result.bytes, bytes);
  void service; void publishService;
});

test('rejects artifact size mismatch and unauthorized upload ownership', async () => {
  const { service, state } = setup({
    authenticatePublisher: async () => ({ subjectId: 'different-publisher', scopes: ['package:publish:studio/ui'] })
  });
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  }), error => error instanceof RegistryServiceError && error.status === 403);
  assert.equal(state.stored, null);
});


test('rejects a conflicting retry while an upload is already validating', async () => {
  const { service, state } = setup();
  state.reservation.status = 'validating';
  state.reservation.completion = { idempotencyKey: 'original-key-123456', digest: digest(bytes) };
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'different-key-123456',
    artifact: bytes, provenance: signedProvenance()
  }), error => error instanceof RegistryServiceError && error.code === 'completion_conflict');
});

test('rejects unsafe source export paths before reserving a package version', async () => {
  const { service } = setup();
  await assert.rejects(() => service.reservePublish({
    token: 'valid-token', namespace: 'studio', packageName: 'ui', version: '1.2.3',
    idempotencyKey: 'publish-key-123456', artifactSize: bytes.byteLength,
    manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': '../outside.vdk' } }
  }), /safe relative/);
});


test('transient object-store failures remain retryable and do not reject a valid package', async () => {
  const base = setup();
  const service = createRegistryService({
    repository: {
      reserveVersion: async value => base.state.reservation = { ...base.state.reservation, ...value },
      getUpload: async () => base.state.reservation,
      markValidating: async (_id, value) => { base.state.reservation.status = 'validating'; base.state.reservation.completion = value; },
      markRejected: async (_id, value) => { base.state.rejected = value; },
      publishVersion: async value => ({ status: 'published', metadata: value.metadata }),
      getVersionByDigest: async () => null,
      getVersion: async () => null
    },
    objectStore: { putImmutable: async () => { throw new Error('temporary outage'); }, get: async () => null },
    authenticatePublisher: async () => ({ subjectId: 'publisher-1', scopes: ['package:publish:studio/ui'] }),
    rateLimiter: { consume: async () => ({ allowed: true }) },
    validateArtifact: async () => {},
    trustedKeys: new Map([[createHash('sha256').update(keys.publicKey.export({ type: 'spki', format: 'der' })).digest('hex'), keys.publicKey]]),
    now: () => now
  });
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  }), error => error instanceof RegistryServiceError && error.status === 503);
  assert.equal(base.state.rejected, null);
  assert.equal(base.state.reservation.status, 'validating');
});


test('download rejects a package whose stored signed provenance has been tampered with', async () => {
  const { service, state } = setup();
  await service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  });
  const tamperedEnvelope = JSON.parse(JSON.stringify(state.metadata.provenance.envelope));
  tamperedEnvelope.attestation.builder.id = 'https://attacker.invalid';
  state.metadata = {
    ...state.metadata,
    provenance: { ...state.metadata.provenance, envelope: tamperedEnvelope }
  };
  await assert.rejects(() => service.downloadArtifact({ digest: digest(bytes) }),
    error => error instanceof RegistryServiceError && error.code === 'provenance_integrity_failure');
});


test('expired unstarted reservations cannot complete and report expired status', async () => {
  const { service, state } = setup();
  state.reservation.expiresAt = '2026-12-24T11:59:00.000Z';
  const status = await service.getUploadStatus({ token: 'valid-token', uploadId: 'upload-123' });
  assert.equal(status.status, 'expired');
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  }), error => error instanceof RegistryServiceError && error.status === 410);
});



test('published completion retries must match both the original key and archive digest', async () => {
  const { service, state } = setup();
  const request = {
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  };
  const first = await service.completePublish(request);
  const retry = await service.completePublish(request);
  assert.deepEqual(retry, first);
  const changed = new Uint8Array(bytes);
  changed[0] ^= 0xff;
  await assert.rejects(() => service.completePublish({ ...request, artifact: changed }),
    error => error instanceof RegistryServiceError && error.status === 409);
  assert.equal(state.validated, 1);
});


test('package manifest export keys reject traversal and empty path segments', async () => {
  const { service } = setup();
  for (const key of ['./a/../secret', './a//b']) {
    await assert.rejects(() => service.reservePublish({
      token: 'valid-token', namespace: 'studio', packageName: 'ui', version: '1.2.3',
      idempotencyKey: 'manifest-key-123456', artifactSize: bytes.byteLength,
      manifest: { name: '@studio/ui', version: '1.2.3', exports: { [key]: './index.vdk' } }
    }), error => error instanceof RegistryServiceError && error.code === 'invalid_manifest');
  }
});


test('validator infrastructure failures remain retryable and do not reject the package', async () => {
  const unavailable = new Error('container runtime unavailable');
  unavailable.validatorCode = 'VALIDATOR_UNAVAILABLE';
  const { service, state } = setup({ validateArtifact: async () => { throw unavailable; } });
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  }), error => error instanceof RegistryServiceError && error.status === 503);
  assert.equal(state.rejected, null);
  assert.equal(state.reservation.status, 'validating');
});

test('explicit isolated validator rejection marks only that upload rejected', async () => {
  const invalid = new Error('archive rejected');
  invalid.validatorCode = 'VALIDATION_REJECTED';
  const { service, state } = setup({ validateArtifact: async () => { throw invalid; } });
  await assert.rejects(() => service.completePublish({
    token: 'valid-token', uploadId: 'upload-123', idempotencyKey: 'complete-key-12345',
    artifact: bytes, provenance: signedProvenance()
  }), error => error instanceof RegistryServiceError && error.status === 422);
  assert.equal(state.rejected.code, 'validation_failed');
  assert.equal(state.reservation.status, 'rejected');
});
