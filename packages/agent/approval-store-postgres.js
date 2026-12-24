import { randomUUID } from 'node:crypto';
import { isPlainDataRecord } from './policy.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DIGEST = /^[a-f0-9]{64}$/;
const text = (value, max = 512) => typeof value === 'string' && value.length > 0 &&
  value.trim() === value && value.length <= max;
const timestamp = value => typeof value === 'string' &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function validatePending(record) {
  if (!isPlainDataRecord(record) ||
      !text(record.subjectId) || !text(record.tenantId) || !text(record.agentName) ||
      !text(record.toolName) || !text(record.capability) ||
      !DIGEST.test(record.argumentsDigest || '') ||
      !isPlainDataRecord(record.arguments) || !isPlainDataRecord(record.resource) ||
      !text(record.resource.type) || !text(record.resource.id) ||
      record.resource.tenantId !== record.tenantId ||
      !timestamp(record.createdAt) || !timestamp(record.expiresAt) ||
      Date.parse(record.expiresAt) <= Date.parse(record.createdAt)) {
    throw new TypeError('Invalid agent approval request record.');
  }
}

/** PostgreSQL approval persistence using atomic conditional state transitions. */
export function createPostgresApprovalStore({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL query adapter is required.');

  return Object.freeze({
    async createPending(record) {
      validatePending(record);
      const approvalId = randomUUID();
      await pool.query(
        "UPDATE vundeka_agent_approvals SET status = 'expired' WHERE status IN ('pending', 'approved') AND expires_at <= $1::timestamptz",
        [record.createdAt]
      );
      try {
        await pool.query(
          'INSERT INTO vundeka_agent_approvals ' +
          '(approval_id, tenant_id, subject_id, agent_name, tool_name, capability, arguments, arguments_digest, resource, resource_type, resource_id, status, created_at, expires_at) ' +
          "VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10, $11, 'pending', $12::timestamptz, $13::timestamptz)",
          [approvalId, record.tenantId, record.subjectId, record.agentName, record.toolName,
            record.capability, JSON.stringify(record.arguments), record.argumentsDigest,
            JSON.stringify(record.resource), record.resource.type, record.resource.id,
            record.createdAt, record.expiresAt]
        );
        return Object.freeze({ approvalId });
      } catch (error) {
        if (error?.code !== '23505') throw error;
        const existing = await pool.query(
          "SELECT approval_id FROM vundeka_agent_approvals WHERE tenant_id = $1 AND subject_id = $2 AND agent_name = $3 AND tool_name = $4 AND capability = $5 AND resource_type = $6 AND resource_id = $7 AND arguments_digest = $8 AND status IN ('pending', 'approved') ORDER BY created_at DESC LIMIT 1",
          [record.tenantId, record.subjectId, record.agentName, record.toolName,
            record.capability, record.resource.type, record.resource.id, record.argumentsDigest]
        );
        if (!existing.rows?.[0]) throw error;
        return Object.freeze({ approvalId: existing.rows[0].approval_id });
      }
    },

    async getPending(approvalId) {
      if (typeof approvalId !== 'string' || !UUID.test(approvalId)) return null;
      const result = await pool.query(
        'SELECT approval_id, tenant_id, subject_id, agent_name, tool_name, capability, ' +
        'arguments, arguments_digest, resource, resource_type, resource_id, status, created_at, expires_at, approved_by, approved_at, consumed_at ' +
        'FROM vundeka_agent_approvals WHERE approval_id = $1::uuid',
        [approvalId]
      );
      const row = result.rows?.[0];
      if (!row) return null;
      return Object.freeze({
        approvalId: row.approval_id, tenantId: row.tenant_id, subjectId: row.subject_id,
        agentName: row.agent_name, toolName: row.tool_name, capability: row.capability,
        arguments: row.arguments, argumentsDigest: row.arguments_digest, resource: row.resource,
        status: row.status, createdAt: new Date(row.created_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
        approvedBy: row.approved_by || undefined,
        approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : undefined,
        consumedAt: row.consumed_at ? new Date(row.consumed_at).toISOString() : undefined
      });
    },

    async approvePending(approvalId, {
      expectedStatus, tenantId, subjectId, agentName, toolName, capability,
      resourceType, resourceId, argumentsDigest, approvedBy, approvedAt
    } = {}) {
      if (typeof approvalId !== 'string' || !UUID.test(approvalId) ||
          expectedStatus !== 'pending' || !text(tenantId) || !text(subjectId) ||
          !text(agentName) || !text(toolName) || !text(capability) ||
          !text(resourceType) || !text(resourceId) || !DIGEST.test(argumentsDigest || '') ||
          !text(approvedBy) || approvedBy === subjectId || !timestamp(approvedAt)) {
        return Object.freeze({ status: 'conflict' });
      }
      const result = await pool.query(
        "UPDATE vundeka_agent_approvals SET status = 'approved', approved_by = $10, approved_at = $11::timestamptz " +
        "WHERE approval_id = $1::uuid AND tenant_id = $2 AND subject_id = $3 " +
        "AND agent_name = $4 AND tool_name = $5 AND capability = $6 " +
        "AND resource_type = $7 AND resource_id = $8 AND arguments_digest = $9 " +
        "AND status = 'pending' AND subject_id <> $10 AND expires_at > $11::timestamptz " +
        'RETURNING approval_id',
        [approvalId, tenantId, subjectId, agentName, toolName, capability,
          resourceType, resourceId, argumentsDigest, approvedBy, approvedAt]
      );
      return Object.freeze({ status: result.rows?.length ? 'approved' : 'conflict' });
    },

    async consumeApproved(approvalId, expected) {
      if (typeof approvalId !== 'string' || !UUID.test(approvalId) ||
          !isPlainDataRecord(expected) || !text(expected.subjectId) || !text(expected.tenantId) ||
          !text(expected.agentName) || !text(expected.toolName) || !text(expected.capability) ||
          !text(expected.resourceType) || !text(expected.resourceId) ||
          !DIGEST.test(expected.argumentsDigest || '') || !timestamp(expected.consumedAt)) return null;
      const result = await pool.query(
        "UPDATE vundeka_agent_approvals SET status = 'consumed', consumed_at = $10::timestamptz " +
        "WHERE approval_id = $1::uuid AND status = 'approved' AND subject_id = $2 AND tenant_id = $3 " +
        'AND agent_name = $4 AND tool_name = $5 AND capability = $6 AND resource_type = $7 ' +
        'AND resource_id = $8 AND arguments_digest = $9 AND expires_at > $10::timestamptz ' +
        'RETURNING approval_id, subject_id, tenant_id, agent_name, tool_name, capability, resource_type, resource_id, arguments_digest',
        [approvalId, expected.subjectId, expected.tenantId, expected.agentName,
          expected.toolName, expected.capability, expected.resourceType,
          expected.resourceId, expected.argumentsDigest, expected.consumedAt]
      );
      const row = result.rows?.[0];
      if (!row) return null;
      return Object.freeze({
        approvalId: row.approval_id, status: 'approved', subjectId: row.subject_id,
        tenantId: row.tenant_id, agentName: row.agent_name, toolName: row.tool_name,
        capability: row.capability, resourceType: row.resource_type,
        resourceId: row.resource_id, argumentsDigest: row.arguments_digest
      });
    }
  });
}
