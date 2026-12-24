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
        "WHERE upload_id = $1::uuid AND (status = 'reserved' OR (status = 'validating' AND completion_key = $2 AND artifact_digest = $3)) RETURNING upload_id",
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
    }
  });
}
