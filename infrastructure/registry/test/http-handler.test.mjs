import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistryHttpHandler } from '../http-handler.mjs';

const provenance = {
  format: 'vundeka.provenance.signature.v1',
  algorithm: 'ed25519',
  keyId: 'a'.repeat(64),
  attestation: {},
  signature: 'signature'
};
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function serviceStub() {
  const calls = [];
  return {
    calls,
    async reservePublish(input) { calls.push(['reserve', input]); return { id: 'upload-123', status: 'reserved' }; },
    async getUploadStatus(input) { calls.push(['status', input]); return { uploadId: input.uploadId, status: 'reserved' }; },
    async completePublish(input) { calls.push(['complete', input]); return { status: 'published' }; },
    async getPackageSummary(input) { calls.push(['summary', input]); return { name: '@studio/ui', latestVersion: '1.2.3' }; },
    async listVersions(input) { calls.push(['versions', input]); return { items: [], nextCursor: null }; },
    async searchPackages(input) { calls.push(['search', input]); return { items: [], nextCursor: null }; },
    async getVersion(input) { calls.push(['version', input]); return { name: '@studio/ui', version: input.version }; },
    async downloadArtifact(input) {
      calls.push(['download', input]);
      return { bytes: new Uint8Array([1, 2, 3]), metadata: {} };
    }
  };
}

test('HTTP handler routes scoped publisher reservation and package reads', async () => {
  const service = serviceStub();
  const handle = createRegistryHttpHandler({ service, rateLimiter: { async consume() { return { allowed: true }; } }, clientAddress: () => '127.0.0.1' });
  const reserved = await handle(new Request('https://registry.test/v1/publishers/studio/packages/ui/versions', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-publisher-token', 'idempotency-key': 'reservation-key-123456', 'content-type': 'application/json' },
    body: JSON.stringify({ version: '1.2.3', manifest: { name: '@studio/ui' }, artifactSize: 3 })
  }));
  assert.equal(reserved.status, 201);
  assert.equal((await reserved.json()).id, 'upload-123');

  const summary = await handle(new Request('https://registry.test/v1/packages/studio/ui'));
  assert.equal(summary.status, 200);
  const versions = await handle(new Request('https://registry.test/v1/packages/studio/ui/versions?limit=5&cursor=abc'));
  assert.equal(versions.status, 200);
  const search = await handle(new Request('https://registry.test/v1/search?q=ui'));
  assert.equal(search.status, 200);
  const exact = await handle(new Request('https://registry.test/v1/packages/studio/ui/versions/1.2.3'));
  assert.equal(exact.status, 200);
  assert.deepEqual(service.calls.map(item => item[0]), ['reserve', 'summary', 'versions', 'search', 'version']);
});

test('HTTP handler completes binary uploads with signed provenance and serves digest artifacts', async () => {
  const service = serviceStub();
  const handle = createRegistryHttpHandler({ service, rateLimiter: { async consume() { return { allowed: true }; } }, clientAddress: () => '127.0.0.1' });
  const completed = await handle(new Request('https://registry.test/v1/uploads/upload-123/complete', {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-publisher-token',
      'idempotency-key': 'complete-key-123456',
      'content-type': 'application/vnd.vundeka.source-package+tar',
      'x-vundeka-provenance': encode(provenance)
    },
    body: new Uint8Array([1, 2, 3])
  }));
  assert.equal(completed.status, 200);
  const call = service.calls[0];
  assert.equal(call[0], 'complete');
  assert.equal(call[1].artifact.byteLength, 3);
  assert.deepEqual(call[1].provenance, provenance);

  const download = await handle(new Request('https://registry.test/v1/artifacts/sha256/' + 'a'.repeat(64)));
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/vnd.vundeka.source-package+tar');
  assert.deepEqual([...new Uint8Array(await download.arrayBuffer())], [1, 2, 3]);
});

test('HTTP handler rejects missing credentials, malformed bodies, oversized paths and unsupported methods safely', async () => {
  const handle = createRegistryHttpHandler({ service: serviceStub(), rateLimiter: { async consume() { return { allowed: true }; } }, clientAddress: () => '127.0.0.1' });
  const unauthorized = await handle(new Request('https://registry.test/v1/publishers/studio/packages/ui/versions', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  }));
  assert.equal(unauthorized.status, 401);
  const invalidJson = await handle(new Request('https://registry.test/v1/publishers/studio/packages/ui/versions', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-publisher-token', 'idempotency-key': 'reservation-key-123456', 'content-type': 'application/json' },
    body: '{bad'
  }));
  assert.equal(invalidJson.status, 400);
  const badPath = await handle(new Request('https://registry.test/v1/packages/studio%2Fadmin/ui'));
  assert.equal(badPath.status, 400);
  const method = await handle(new Request('https://registry.test/v1/search?q=ui', { method: 'DELETE' }));
  assert.equal(method.status, 405);
  const error = await method.json();
  assert.ok(error.requestId);
  assert.equal('stack' in error, false);
});


test('HTTP handler bounds provenance headers before JSON parsing', async () => {
  const handle = createRegistryHttpHandler({ service: serviceStub(), rateLimiter: { async consume() { return { allowed: true }; } }, clientAddress: () => '127.0.0.1' });
  const response = await handle(new Request('https://registry.test/v1/uploads/upload-123/complete', {
    method: 'POST',
    headers: {
      authorization: 'Bearer valid-publisher-token',
      'idempotency-key': 'complete-key-123456',
      'content-type': 'application/vnd.vundeka.source-package+tar',
      'x-vundeka-provenance': 'a'.repeat(8193)
    },
    body: new Uint8Array([1])
  }));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'missing_provenance');
});


test('HTTP handler rate-limits every client request using a trusted address adapter', async () => {
  let keys = [];
  const handle = createRegistryHttpHandler({
    service: serviceStub(),
    clientAddress: () => '203.0.113.9',
    rateLimiter: { async consume(key, policy) { keys.push({ key, policy }); return { allowed: false }; } }
  });
  const response = await handle(new Request('https://registry.test/v1/search?q=ui'));
  assert.equal(response.status, 429);
  assert.equal(keys.length, 1);
  assert.match(keys[0].key, /^registry:http:[a-f0-9]{64}$/);
  assert.equal(keys[0].policy.limit, 120);
});
