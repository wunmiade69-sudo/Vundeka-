import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresRegistryRepository, RegistryRepositoryConflict } from '../postgres-repository.mjs';

function fakePool() {
  const state = { uploads: new Map(), versions: new Map(), statements: [] };
  const query = async (sql, params = []) => {
    state.statements.push(sql);
    if (sql.startsWith('SELECT * FROM vundeka_registry_uploads WHERE publisher_id')) {
      const row = [...state.uploads.values()].find(x => x.publisher_id === params[0] && x.idempotency_key === params[1]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (sql.startsWith("UPDATE vundeka_registry_uploads SET status = 'expired'")) {
      for (const row of state.uploads.values()) {
        if (row.namespace === params[0] && row.package_name === params[1] && row.version === params[2] &&
            row.status === 'reserved' && Date.parse(row.expires_at) <= Date.now()) row.status = 'expired';
      }
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO vundeka_registry_uploads')) {
      if ([...state.uploads.values()].some(x => x.namespace === params[1] && x.package_name === params[2] && x.version === params[3] && ['reserved', 'validating', 'published'].includes(x.status))) {
        const error = new Error('unique conflict'); error.code = '23505'; throw error;
      }
      const row = {
        upload_id: params[0], namespace: params[1], package_name: params[2], version: params[3],
        manifest: JSON.parse(params[4]), artifact_size: params[5], publisher_id: params[6],
        idempotency_key: params[7], status: 'reserved', expires_at: params[8]
      };
      state.uploads.set(row.upload_id, row);
      return { rows: [{ ...row }] };
    }
    if (sql.startsWith('SELECT * FROM vundeka_registry_uploads WHERE upload_id')) {
      const row = state.uploads.get(params[0]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (sql.startsWith('UPDATE vundeka_registry_uploads SET status = \'validating\'')) {
      const row = state.uploads.get(params[0]);
      if (!row || !(row.status === 'reserved' ||
          (row.status === 'validating' && row.completion_key === params[1] && row.artifact_digest === params[2]))) return { rows: [] };
      Object.assign(row, { status: 'validating', completion_key: params[1], artifact_digest: params[2], provenance_key_id: params[3] });
      return { rows: [{ upload_id: row.upload_id }] };
    }
    if (sql.startsWith('UPDATE vundeka_registry_uploads SET status = \'rejected\'')) {
      const row = state.uploads.get(params[0]);
      if (row?.status === 'validating') Object.assign(row, { status: 'rejected', rejection_code: params[1] });
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO vundeka_registry_versions')) {
      const key = [params[0], params[1], params[2]].join('/');
      if (state.versions.has(key)) { const error = new Error('duplicate'); error.code = '23505'; throw error; }
      state.versions.set(key, { metadata: JSON.parse(params[3]), provenance: JSON.parse(params[4]) });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE vundeka_registry_uploads SET status = \'published\'')) {
      const row = state.uploads.get(params[0]);
      if (!row || row.status !== 'validating') return { rows: [] };
      Object.assign(row, { status: 'published', result: JSON.parse(params[1]) });
      return { rows: [{ upload_id: row.upload_id }] };
    }
    if (sql.startsWith('SELECT metadata FROM (')) return { rows: [] };
    if (sql.includes('versions_count')) return { rows: [{ versions_count: 1, latest: { name: '@studio/ui', version: '1.2.3' } }] };
    if (sql.startsWith('SELECT metadata FROM vundeka_registry_versions WHERE namespace') && sql.includes('ORDER BY published_at')) {
      return { rows: [{ metadata: { version: '1.2.3' } }, { metadata: { version: '1.2.2' } }] };
    }
    if (sql.startsWith('SELECT metadata FROM vundeka_registry_versions WHERE metadata')) {
      const row = [...state.versions.values()].find(x => x.metadata.artifact.sha256 === params[0]);
      return { rows: row ? [{ metadata: row.metadata }] : [] };
    }
    if (sql.startsWith('SELECT metadata FROM vundeka_registry_versions WHERE namespace')) {
      const row = state.versions.get([params[0], params[1], params[2]].join('/'));
      return { rows: row ? [{ metadata: row.metadata }] : [] };
    }
    return { rows: [] };
  };
  return {
    state,
    async query(sql, params) { return query(sql, params); },
    async connect() {
      return {
        query,
        release() { state.statements.push('RELEASE'); }
      };
    }
  };
}

test('PostgreSQL repository reserves immutable coordinates and returns identical idempotent retries', async () => {
  const pool = fakePool();
  const repository = createPostgresRegistryRepository({ pool });
  const input = {
    namespace: 'studio', packageName: 'ui', version: '1.2.3',
    manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': './index.vdk' } },
    artifactSize: 15, publisherId: 'publisher-1', idempotencyKey: 'reservation-key-123456',
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString()
  };
  const first = await repository.reserveVersion(input);
  const second = await repository.reserveVersion(input);
  assert.equal(first.id, second.id);
  assert.equal(second.status, 'reserved');
  await assert.rejects(() => repository.reserveVersion({ ...input, version: '1.2.4' }),
    error => error instanceof RegistryRepositoryConflict);
});

test('publication is transactional, immutable and readable by exact version and digest', async () => {
  const pool = fakePool();
  const repository = createPostgresRegistryRepository({ pool });
  const reservation = await repository.reserveVersion({
    namespace: 'studio', packageName: 'ui', version: '1.2.3',
    manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': './index.vdk' } },
    artifactSize: 15, publisherId: 'publisher-1', idempotencyKey: 'reservation-key-123456',
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString()
  });
  const digest = 'a'.repeat(64);
  await repository.markValidating(reservation.id, {
    idempotencyKey: 'completion-key-123456', digest, provenanceKeyId: 'b'.repeat(64)
  });
  const metadata = {
    name: '@studio/ui', version: '1.2.3', status: 'available',
    artifact: { sha256: digest }, publishedAt: '2026-12-24T12:01:00.000Z'
  };
  const result = await repository.publishVersion({
    uploadId: reservation.id, namespace: 'studio', packageName: 'ui', version: '1.2.3',
    publisherId: 'publisher-1', metadata, provenance: { signature: 'signed' },
    idempotencyKey: 'completion-key-123456'
  });
  assert.equal(result.status, 'published');
  assert.deepEqual(await repository.getVersion('studio', 'ui', '1.2.3'), metadata);
  assert.deepEqual(await repository.getVersionByDigest(digest), metadata);
  const retry = await repository.publishVersion({
    uploadId: reservation.id, namespace: 'studio', packageName: 'ui', version: '1.2.3',
    publisherId: 'publisher-1', metadata, provenance: { signature: 'signed' },
    idempotencyKey: 'completion-key-123456'
  });
  assert.deepEqual(retry, result);
  assert.ok(pool.state.statements.includes('COMMIT'));
});

test('repository rejects completion fingerprints that change during validation', async () => {
  const pool = fakePool();
  const repository = createPostgresRegistryRepository({ pool });
  const reservation = await repository.reserveVersion({
    namespace: 'studio', packageName: 'ui', version: '1.2.3',
    manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': './index.vdk' } },
    artifactSize: 15, publisherId: 'publisher-1', idempotencyKey: 'reservation-key-123456',
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString()
  });
  await repository.markValidating(reservation.id, {
    idempotencyKey: 'completion-key-123456', digest: 'a'.repeat(64), provenanceKeyId: 'b'.repeat(64)
  });
  await assert.rejects(() => repository.markValidating(reservation.id, {
    idempotencyKey: 'other-completion-key-123456', digest: 'c'.repeat(64), provenanceKeyId: 'd'.repeat(64)
  }), error => error instanceof RegistryRepositoryConflict);
});


test('PostgreSQL repository bounds version pagination and excludes yanked packages from discovery', async () => {
  const pool = fakePool();
  const repository = createPostgresRegistryRepository({ pool });
  const summary = await repository.getPackageSummary('studio', 'ui');
  assert.equal(summary.latestVersion, '1.2.3');
  const first = await repository.listVersions('studio', 'ui', { limit: 1 });
  assert.equal(first.items.length, 1);
  assert.ok(first.nextCursor);
  const second = await repository.listVersions('studio', 'ui', { limit: 1, cursor: first.nextCursor });
  assert.equal(second.items.length, 1);
  const search = await repository.searchPackages('ui', { limit: 10 });
  assert.deepEqual(search.items, []);
  assert.ok(pool.state.statements.some(sql => sql.includes("metadata->>'status' <> 'yanked'")));
});


test('expired reservations release unpublished coordinates for a new idempotent upload', async () => {
  const pool = fakePool();
  const repository = createPostgresRegistryRepository({ pool });
  const base = {
    namespace: 'studio', packageName: 'ui', version: '1.2.3',
    manifest: { name: '@studio/ui', version: '1.2.3', exports: { '.': './index.vdk' } },
    artifactSize: 15, publisherId: 'publisher-1'
  };
  const old = await repository.reserveVersion({
    ...base, idempotencyKey: 'expired-reservation-123456',
    expiresAt: new Date(Date.now() - 60_000).toISOString()
  });
  const fresh = await repository.reserveVersion({
    ...base, idempotencyKey: 'fresh-reservation-123456',
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString()
  });
  assert.notEqual(fresh.id, old.id);
  assert.equal((await repository.getUpload(old.id)).status, 'expired');
  assert.equal(fresh.status, 'reserved');
});
