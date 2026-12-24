import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresApprovalStore } from '../packages/agent/approval-store-postgres.js';

const record = () => ({
  subjectId: 'user-1',
  tenantId: 'tenant-a',
  agentName: 'CatalogAgent',
  toolName: 'updateCatalog',
  capability: 'catalog.write',
  arguments: Object.assign(Object.create(null), { query: 'tea' }),
  argumentsDigest: 'a'.repeat(64),
  resource: Object.assign(Object.create(null), { type: 'catalog', id: 'catalog-1', tenantId: 'tenant-a' }),
  createdAt: '2026-12-24T12:00:00.000Z',
  expiresAt: '2026-12-24T12:10:00.000Z'
});

test('PostgreSQL approval adapter persists pending records and approves by conditional update', async () => {
  const calls = [];
  let row;
  const pool = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith('INSERT')) {
        row = { approval_id: params[0], tenant_id: params[1], subject_id: params[2],
          agent_name: params[3], tool_name: params[4], capability: params[5],
          arguments: JSON.parse(params[6]), arguments_digest: params[7],
          resource: JSON.parse(params[8]), resource_type: params[9], resource_id: params[10], status: 'pending',
          created_at: params[11], expires_at: params[12] };
        return { rows: [] };
      }
      if (sql.startsWith('SELECT')) return { rows: row ? [row] : [] };
      if (sql.startsWith('UPDATE') && sql.includes("status = 'approved'")) {
        if (!row || row.status !== 'pending' || row.tenant_id !== params[1] ||
            row.subject_id !== params[2] || row.agent_name !== params[3] ||
            row.tool_name !== params[4] || row.capability !== params[5] ||
            row.resource_type !== params[6] || row.resource_id !== params[7] ||
            row.arguments_digest !== params[8] || row.subject_id === params[9] ||
            Date.parse(row.expires_at) <= Date.parse(params[10])) return { rows: [] };
        row.status = 'approved'; row.approved_by = params[9]; row.approved_at = params[10];
        return { rows: [{ approval_id: row.approval_id }] };
      }
      return { rows: [] };
    }
  };
  const store = createPostgresApprovalStore({ pool });
  const created = await store.createPending(record());
  assert.match(created.approvalId, /^[0-9a-f-]{36}$/);
  const pending = await store.getPending(created.approvalId);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.arguments.query, 'tea');
  const expected = {
    expectedStatus: 'pending', tenantId: 'tenant-a', subjectId: 'user-1',
    agentName: 'CatalogAgent', toolName: 'updateCatalog', capability: 'catalog.write',
    resourceType: 'catalog', resourceId: 'catalog-1', argumentsDigest: 'a'.repeat(64),
    approvedBy: 'reviewer-1', approvedAt: '2026-12-24T12:01:00.000Z'
  };
  assert.equal((await store.approvePending(created.approvalId, expected)).status, 'approved');
  const update = calls.find(call => call.sql.includes("status = 'approved'"));
  assert.ok(update.sql.includes('tenant_id = $2 AND subject_id = $3'));
  assert.ok(update.sql.includes('agent_name = $4 AND tool_name = $5 AND capability = $6'));
  assert.ok(update.sql.includes('resource_type = $7 AND resource_id = $8 AND arguments_digest = $9'));
  assert.ok(update.sql.includes("subject_id <> $10 AND expires_at > $11"));
  assert.deepEqual(update.params.slice(1, 9), [
    'tenant-a', 'user-1', 'CatalogAgent', 'updateCatalog', 'catalog.write',
    'catalog', 'catalog-1', 'a'.repeat(64)
  ]);
});

test('consumption is a one-use compare-and-set bound to exact identity and action digest', async () => {
  const calls = [];
  let status = 'approved';
  const pool = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (!sql.startsWith('UPDATE')) return { rows: [] };
      if (status !== 'approved' || params[1] !== 'user-1' || params[2] !== 'tenant-a' ||
          params[3] !== 'CatalogAgent' || params[4] !== 'updateCatalog' ||
          params[5] !== 'catalog.write' || params[6] !== 'catalog' ||
          params[7] !== 'catalog-1' || params[8] !== 'a'.repeat(64)) return { rows: [] };
      status = 'consumed';
      return { rows: [{
        approval_id: params[0], subject_id: params[1], tenant_id: params[2],
        agent_name: params[3], tool_name: params[4], capability: params[5],
        resource_type: params[6], resource_id: params[7], arguments_digest: params[8]
      }] };
    }
  };
  const store = createPostgresApprovalStore({ pool });
  const id = '4e0c8d1a-67e1-4c56-8f8a-4cfe21d9a123';
  const expected = {
    subjectId: 'user-1', tenantId: 'tenant-a', agentName: 'CatalogAgent',
    toolName: 'updateCatalog', capability: 'catalog.write',
    resourceType: 'catalog', resourceId: 'catalog-1',
    argumentsDigest: 'a'.repeat(64), consumedAt: '2026-12-24T12:02:00.000Z'
  };
  const result = await store.consumeApproved(id, expected);
  assert.equal(result.status, 'approved');
  assert.equal(result.approvalId, id);
  assert.equal(await store.consumeApproved(id, expected), null);
  assert.match(calls[0].sql, /status = 'approved'/);
  assert.match(calls[0].sql, /arguments_digest = \$9/);
  assert.match(calls[0].sql, /expires_at > \$10/);
});

test('rejects malformed pending records and never sends them to PostgreSQL', async () => {
  let calls = 0;
  const store = createPostgresApprovalStore({ pool: { async query() { calls += 1; return { rows: [] }; } } });
  await assert.rejects(() => store.createPending({ ...record(), argumentsDigest: 'bad' }), /Invalid agent approval/);
  assert.equal(calls, 0);
});


test('PostgreSQL approval store reuses a pending request with the same action fingerprint', async () => {
  const existingId = '4e0c8d1a-67e1-4c56-8f8a-4cfe21d9a123';
  const calls = [];
  const store = createPostgresApprovalStore({
    pool: {
      async query(sql, params) {
        calls.push(sql);
        if (sql.startsWith('INSERT')) { const error = new Error('unique'); error.code = '23505'; throw error; }
        if (sql.startsWith('SELECT approval_id')) return { rows: [{ approval_id: existingId }] };
        return { rows: [] };
      }
    }
  });
  const created = await store.createPending(record());
  assert.equal(created.approvalId, existingId);
  assert.equal(calls.length, 3);
});


test('PostgreSQL approval compare-and-set fails closed when any request identity field changed', async () => {
  const rows = [];
  const store = createPostgresApprovalStore({
    pool: {
      async query(sql, params = []) {
        if (!sql.startsWith('UPDATE')) return { rows: [] };
        rows.push({ sql, params });
        return { rows: [] };
      }
    }
  });
  const update = {
    expectedStatus: 'pending', tenantId: 'tenant-a', subjectId: 'user-1',
    agentName: 'CatalogAgent', toolName: 'updateCatalog', capability: 'catalog.write',
    resourceType: 'catalog', resourceId: 'catalog-1', argumentsDigest: 'a'.repeat(64),
    approvedBy: 'reviewer-1', approvedAt: '2026-12-24T12:01:00.000Z'
  };
  const changedFields = [
    { tenantId: 'tenant-b' },
    { subjectId: 'user-2' },
    { agentName: 'OtherAgent' },
    { toolName: 'deleteCatalog' },
    { capability: 'catalog.delete' },
    { resourceType: 'account' },
    { resourceId: 'catalog-2' },
    { argumentsDigest: 'b'.repeat(64) }
  ];
  for (const change of changedFields) {
    const result = await store.approvePending('4e0c8d1a-67e1-4c56-8f8a-4cfe21d9a123', { ...update, ...change });
    assert.equal(result.status, 'conflict');
  }
  assert.equal(rows.length, changedFields.length);
});
