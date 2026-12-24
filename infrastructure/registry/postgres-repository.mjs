import { randomUUID } from 'node:crypto';
import { canonicalizeProvenance } from './provenance.mjs';

export class RegistryRepositoryConflict extends Error {
  constructor(message) {
    super(message);
    this.name = 'RegistryRepositoryConflict';
    this.code = 'REGISTRY_CONFLICT';
  }
}

const sameJson = (left, right) => canonicalizeProvenance(left) === canonicalizeProvenance(right);
const mapUpload = row => row ? ({
  id: row.upload_id, namespace: row.namespace, packageName: row.package_name,
  version: row.version, manifest: row.manifest, artifactSize: Number(row.artifact_size),
  publisherId: row.publisher_id, idempotencyKey: row.idempotency_key, status: row.status,
  expiresAt: new Date(row.expires_at).toISOString(),
  completion: row.completion_key ? {
    idempotencyKey: row.completion_key, digest: row.artifact_digest,
    provenanceKeyId: row.provenance_key_id
  } : undefined,
  rejectionCode: row.rejection_code || undefined, result: row.result || undefined
}) : null;

function requirePool(pool) {
  if (!pool || typeof pool.connect !== 'function' || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.');
  }
}

function decodeOffset(cursor) {
  if (cursor === null || cursor === undefined) return 0;
  try {
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') !== cursor) throw new Error('invalid cursor');
    const value = JSON.parse(bytes.toString('utf8'));
    if (!Number.isSafeInteger(value.offset) || value.offset < 0 || value.offset > 1000000) throw new Error('invalid offset');
    return value.offset;
  } catch {
    throw new TypeError('Invalid pagination cursor.');
  }
}

const encodeOffset = offset => offset >= 1000000
  ? null
  : Buffer.from(JSON.stringify({ offset })).toString('base64url');

function pageResult(rows, limit, offset) {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(row => row.metadata);
  return { items, nextCursor: hasMore ? encodeOffset(offset + limit) : null };
}

export function createPostgresRegistryRepository({ pool } = {}) {
  requirePool(pool);

  return Object.freeze({
    async reserveVersion(input) {
      const client = await pool.connect();
      const uploadId = randomUUID();
      try {
        await client.query('BEGIN');
        const existing = await client.query(
          'SELECT * FROM vundeka_registry_uploads WHERE publisher_id = $1 AND idempotency_key = $2 FOR UPDATE',
          [input.publisherId, input.idempotencyKey]
        );
        if (existing.rows?.[0]) {
          const row = existing.rows[0];
          if (row.namespace !== input.namespace || row.package_name !== input.packageName ||
              row.version !== input.version || Number(row.artifact_size) !== input.artifactSize ||
              !sameJson(row.manifest, input.manifest)) {
            throw new RegistryRepositoryConflict('Idempotency key was already used for a different package reservation.');
          }
          await client.query('COMMIT');
          return mapUpload(row);
        }
        await client.query(
          "UPDATE vundeka_registry_uploads SET status = 'expired' " +
          "WHERE namespace = $1 AND package_name = $2 AND version = $3 AND status = 'reserved' AND expires_at <= now()",
          [input.namespace, input.packageName, input.version]
        );
        const inserted = await client.query(
          'INSERT INTO vundeka_registry_uploads ' +
          '(upload_id, namespace, package_name, version, manifest, artifact_size, publisher_id, idempotency_key, status, expires_at) ' +
          "VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6, $7, $8, 'reserved', $9::timestamptz) RETURNING *",
          [uploadId, input.namespace, input.packageName, input.version, JSON.stringify(input.manifest),
            input.artifactSize, input.publisherId, input.idempotencyKey, input.expiresAt]
        );
        await client.query('COMMIT');
        return mapUpload(inserted.rows[0]);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23505') {
          const retry = await pool.query(
            'SELECT * FROM vundeka_registry_uploads WHERE publisher_id = $1 AND idempotency_key = $2',
            [input.publisherId, input.idempotencyKey]
          );
          const row = retry.rows?.[0];
          if (row && row.namespace === input.namespace && row.package_name === input.packageName &&
              row.version === input.version && Number(row.artifact_size) === input.artifactSize &&
              sameJson(row.manifest, input.manifest)) return mapUpload(row);
          throw new RegistryRepositoryConflict('Package version is already reserved or published.');
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async getUpload(uploadId) {
      const result = await pool.query('SELECT * FROM vundeka_registry_uploads WHERE upload_id = $1::uuid', [uploadId]);
      return mapUpload(result.rows?.[0]);
    },

    async markValidating(uploadId, { idempotencyKey, digest, provenanceKeyId }) {
      const result = await pool.query(
        "UPDATE vundeka_registry_uploads SET status = 'validating', completion_key = $2, artifact_digest = $3, provenance_key_id = $4 " +
        "WHERE upload_id = $1::uuid AND ((status = 'reserved' AND expires_at > now()) OR (status = 'validating' AND completion_key = $2 AND artifact_digest = $3)) RETURNING upload_id",
        [uploadId, idempotencyKey, digest, provenanceKeyId]
      );
      if (!result.rows?.length) throw new RegistryRepositoryConflict('Upload state or completion fingerprint conflicts with an existing operation.');
    },

    async markRejected(uploadId, { code }) {
      await pool.query(
        "UPDATE vundeka_registry_uploads SET status = 'rejected', rejection_code = $2 WHERE upload_id = $1::uuid AND status = 'validating'",
        [uploadId, code]
      );
    },

    async publishVersion(input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const selected = await client.query(
          'SELECT * FROM vundeka_registry_uploads WHERE upload_id = $1::uuid FOR UPDATE',
          [input.uploadId]
        );
        const upload = selected.rows?.[0];
        if (!upload || upload.publisher_id !== input.publisherId ||
            upload.namespace !== input.namespace || upload.package_name !== input.packageName ||
            upload.version !== input.version || upload.completion_key !== input.idempotencyKey ||
            upload.artifact_digest !== input.metadata.artifact.sha256) {
          throw new RegistryRepositoryConflict('Upload does not match the immutable publication request.');
        }
        if (upload.status === 'published') {
          if (!upload.result) throw new RegistryRepositoryConflict('Published upload is missing its immutable result.');
          await client.query('COMMIT');
          return upload.result;
        }
        if (upload.status !== 'validating') throw new RegistryRepositoryConflict('Upload is not in the validating state.');
        await client.query(
          'INSERT INTO vundeka_registry_versions (namespace, package_name, version, metadata, provenance, publisher_id, published_at) ' +
          'VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::timestamptz)',
          [input.namespace, input.packageName, input.version, JSON.stringify(input.metadata),
            JSON.stringify(input.provenance), input.publisherId, input.metadata.publishedAt]
        );
        const resultValue = { status: 'published', metadata: input.metadata };
        const updated = await client.query(
          "UPDATE vundeka_registry_uploads SET status = 'published', result = $2::jsonb WHERE upload_id = $1::uuid AND status = 'validating' RETURNING upload_id",
          [input.uploadId, JSON.stringify(resultValue)]
        );
        if (!updated.rows?.length) throw new RegistryRepositoryConflict('Upload publication state changed concurrently.');
        await client.query('COMMIT');
        return resultValue;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23505') throw new RegistryRepositoryConflict('Package version is immutable and already exists.');
        throw error;
      } finally {
        client.release();
      }
    },

    async getVersionByDigest(digest) {
      const result = await pool.query(
        "SELECT metadata FROM vundeka_registry_versions WHERE metadata #>> '{artifact,sha256}' = $1 LIMIT 1",
        [digest]
      );
      return result.rows?.[0]?.metadata || null;
    },

    async getVersion(namespace, packageName, version) {
      const result = await pool.query(
        'SELECT metadata FROM vundeka_registry_versions WHERE namespace = $1 AND package_name = $2 AND version = $3',
        [namespace, packageName, version]
      );
      return result.rows?.[0]?.metadata || null;
    },

    async getPackageSummary(namespace, packageName) {
      const result = await pool.query(
        "SELECT (count(*) FILTER (WHERE metadata->>'status' <> 'yanked'))::int AS versions_count, " +
        "(array_agg(metadata ORDER BY published_at DESC))[1] AS latest " +
        'FROM vundeka_registry_versions WHERE namespace = $1 AND package_name = $2',
        [namespace, packageName]
      );
      const row = result.rows?.[0];
      if (!row || !row.latest) return null;
      return {
        name: '@' + namespace + '/' + packageName,
        latestVersion: row.latest.version,
        versionsCount: Number(row.versions_count || 0)
      };
    },

    async listVersions(namespace, packageName, { cursor = null, limit = 25 } = {}) {
      const offset = decodeOffset(cursor);
      const result = await pool.query(
        'SELECT metadata FROM vundeka_registry_versions WHERE namespace = $1 AND package_name = $2 ' +
        'ORDER BY published_at DESC, version DESC LIMIT $3 OFFSET $4',
        [namespace, packageName, limit + 1, offset]
      );
      return pageResult(result.rows || [], limit, offset);
    },

    async searchPackages(query, { cursor = null, limit = 25 } = {}) {
      const offset = decodeOffset(cursor);
      const result = await pool.query(
        'SELECT metadata FROM (' +
        'SELECT DISTINCT ON (namespace, package_name) namespace, package_name, published_at, metadata ' +
        'FROM vundeka_registry_versions ' +
        "WHERE metadata->>'status' <> 'yanked' AND (namespace || '/' || package_name) ILIKE '%' || $1 || '%' " +
        'ORDER BY namespace, package_name, published_at DESC' +
        ') AS latest_packages ORDER BY published_at DESC, namespace, package_name LIMIT $2 OFFSET $3',
        [query, limit + 1, offset]
      );
      return pageResult(result.rows || [], limit, offset);
    }
  });
}
