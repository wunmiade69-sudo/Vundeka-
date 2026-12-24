CREATE TABLE IF NOT EXISTS vundeka_registry_uploads (
  upload_id uuid PRIMARY KEY,
  namespace text NOT NULL,
  package_name text NOT NULL,
  version text NOT NULL,
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  artifact_size bigint NOT NULL CHECK (artifact_size BETWEEN 1 AND 52428800),
  publisher_id text NOT NULL,
  idempotency_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'validating', 'published', 'rejected', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completion_key text,
  artifact_digest char(64),
  provenance_key_id char(64),
  rejection_code text,
  result jsonb,
  UNIQUE (publisher_id, idempotency_key),
  CHECK (artifact_digest IS NULL OR artifact_digest ~ '^[a-f0-9]{64}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS vundeka_registry_uploads_coordinate_idx
  ON vundeka_registry_uploads (namespace, package_name, version)
  WHERE status IN ('reserved', 'validating', 'published');

CREATE INDEX IF NOT EXISTS vundeka_registry_uploads_publisher_idx
  ON vundeka_registry_uploads (publisher_id, created_at DESC);

CREATE INDEX IF NOT EXISTS vundeka_registry_uploads_expiry_idx
  ON vundeka_registry_uploads (expires_at)
  WHERE status IN ('reserved', 'validating');

CREATE TABLE IF NOT EXISTS vundeka_registry_versions (
  namespace text NOT NULL,
  package_name text NOT NULL,
  version text NOT NULL,
  metadata jsonb NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
  provenance jsonb NOT NULL CHECK (jsonb_typeof(provenance) = 'object'),
  publisher_id text NOT NULL,
  published_at timestamptz NOT NULL,
  PRIMARY KEY (namespace, package_name, version)
);

CREATE INDEX IF NOT EXISTS vundeka_registry_versions_digest_idx
  ON vundeka_registry_versions ((metadata #>> '{artifact,sha256}'));

CREATE INDEX IF NOT EXISTS vundeka_registry_versions_published_idx
  ON vundeka_registry_versions (namespace, package_name, published_at DESC);


CREATE OR REPLACE FUNCTION vundeka_reject_package_version_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Published package version metadata is immutable';
END;
$$;

DROP TRIGGER IF EXISTS vundeka_registry_versions_immutable ON vundeka_registry_versions;
CREATE TRIGGER vundeka_registry_versions_immutable
  BEFORE UPDATE OR DELETE ON vundeka_registry_versions
  FOR EACH ROW EXECUTE FUNCTION vundeka_reject_package_version_mutation();
