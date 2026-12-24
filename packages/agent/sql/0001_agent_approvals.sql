-- Apply once to the trusted application database.
CREATE TABLE IF NOT EXISTS vundeka_agent_approvals (
  approval_id uuid PRIMARY KEY,
  tenant_id text NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 512),
  subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 512),
  agent_name text NOT NULL CHECK (length(agent_name) BETWEEN 1 AND 512),
  tool_name text NOT NULL CHECK (length(tool_name) BETWEEN 1 AND 512),
  capability text NOT NULL CHECK (length(capability) BETWEEN 1 AND 512),
  arguments jsonb NOT NULL CHECK (jsonb_typeof(arguments) = 'object'),
  arguments_digest char(64) NOT NULL CHECK (arguments_digest ~ '^[a-f0-9]{64}$'),
  resource jsonb NOT NULL CHECK (jsonb_typeof(resource) = 'object'),
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'consumed', 'rejected', 'expired')),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  approved_by text,
  approved_at timestamptz,
  consumed_at timestamptz,
  CHECK (approved_by IS NULL OR approved_by <> subject_id),
  CHECK ((status = 'pending' AND approved_by IS NULL AND approved_at IS NULL AND consumed_at IS NULL)
      OR (status = 'approved' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND consumed_at IS NULL)
      OR (status = 'consumed' AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND consumed_at IS NOT NULL)
      OR status IN ('rejected', 'expired'))
);

CREATE INDEX IF NOT EXISTS vundeka_agent_approvals_pending_tenant_idx
  ON vundeka_agent_approvals (tenant_id, created_at DESC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS vundeka_agent_approvals_subject_idx
  ON vundeka_agent_approvals (tenant_id, subject_id, created_at DESC);


CREATE UNIQUE INDEX IF NOT EXISTS vundeka_agent_approvals_active_fingerprint_idx
  ON vundeka_agent_approvals
    (tenant_id, subject_id, agent_name, tool_name, capability, resource_type, resource_id, arguments_digest)
  WHERE status IN ('pending', 'approved');
