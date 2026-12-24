import test from "node:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { loadMigrations, migrationChecksum, runMigrations } from "../migrations.mjs";
import { RedisRateLimiter } from "../redis-rate-limit.mjs";
import { S3ArtifactStore } from "../s3-object-store.mjs";
import { validatorArgs } from "../oci-validator.mjs";

test("migration runner applies ordered migrations and verifies immutable checksums", async () => {
  const log = [];
  const pool = { async connect() { return {
    async query(sql, args = []) {
      log.push([sql.trim().split(/\s+/).slice(0, 3).join(" "), args]);
      if (sql.startsWith("SELECT name, checksum")) return { rows: [] };
      return { rows: [] };
    }, release() { log.push(["RELEASE", []]); }
  }; } };
  const migrations = [
    { name: "0002_add_index.sql", sql: "CREATE INDEX x ON t(id);" },
    { name: "0001_create_table.sql", sql: "CREATE TABLE t(id int);" }
  ];
  const result = await runMigrations(pool, migrations);
  assert.deepEqual(result.applied, ["0001_create_table.sql", "0002_add_index.sql"]);
  assert.ok(log.some(([q]) => q === "SELECT pg_advisory_lock($1::bigint)"));
  assert.equal(migrationChecksum("select 1"), migrationChecksum("select 1"));
  await assert.rejects(() => runMigrations(pool, [{ ...migrations[0], name: "../bad.sql" }]), /safe numbered/);
});

test("Redis limiter uses one atomic script and validates policy inputs", async () => {
  const calls = [];
  const limiter = new RedisRateLimiter({ async eval(script, options) { calls.push({ script, options }); return [3, 1200]; } });
  assert.deepEqual(await limiter.consume("publisher:abc", { limit: 3, windowMs: 60_000 }), {
    allowed: true, limit: 3, remaining: 0, resetMs: 1200
  });
  assert.equal(calls.length, 1);
  await assert.rejects(() => limiter.consume("../secret", { limit: 3, windowMs: 60_000 }), /Invalid rate-limit key/);
});

test("S3 adapter writes digest-addressed immutable objects and verifies existing keys", async () => {
  const sent = [];
  class Put { constructor(input) { this.input = input; } }
  class Get { constructor(input) { this.input = input; } }
  class Head { constructor(input) { this.input = input; } }
  const store = new S3ArtifactStore({
    bucket: "vundeka-artifacts",
    commands: { PutObjectCommand: Put, GetObjectCommand: Get, HeadObjectCommand: Head },
    client: { async send(command) {
      sent.push(command);
      if (command instanceof Put) return {};
      if (command instanceof Head) return { Metadata: { sha256: "a".repeat(64) }, ContentLength: 3 };
      return { Body: "stream" };
    } }
  });
  const result = await store.putImmutable("a".repeat(64), new Uint8Array([1, 2, 3]), 3);
  assert.equal(result.created, true);
  assert.equal(sent[0].input.IfNoneMatch, "*");
  assert.equal(sent[0].input.ContentType, "application/vnd.vundeka.source-package+tar");
  assert.equal(sent[0].input.ServerSideEncryption, "AES256");
  assert.match(result.key, /^sha256\/aa\//);
  await assert.rejects(() => store.putImmutable("../bad", new Uint8Array(), 0), /SHA-256/);
});

test("OCI validator requires pinned images and enforces container hardening", () => {
  const args = validatorArgs({
    image: "registry.example/validator@sha256:" + "b".repeat(64),
    inputDir: "/srv/quarantine/input", outputDir: "/srv/quarantine/output"
  });
  for (const required of ["--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit", "65532:65532", "/output:rw,noexec,nosuid,nodev,size=64m,mode=1777"]) {
    assert.ok(args.includes(required));
  }
  assert.equal(args.some(value => value.includes("dst=/output")), false);
  assert.throws(() => validatorArgs({ image: "latest", inputDir: "/in", outputDir: "/out" }), /pinned/);
});


test("S3 adapter requires an explicit KMS key when KMS encryption is selected", () => {
  class Command {}
  assert.throws(() => new S3ArtifactStore({
    bucket: 'vundeka-artifacts',
    commands: { PutObjectCommand: Command, GetObjectCommand: Command, HeadObjectCommand: Command },
    client: { async send() {} },
    serverSideEncryption: 'aws:kms'
  }), /KMS key ID/);
});


test('migration loader accepts only bounded numbered SQL files and rejects symlinks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'vundeka-migrations-'));
  try {
    await writeFile(join(directory, '0001_registry.sql'), 'CREATE TABLE registry_test(id int);');
    await writeFile(join(directory, 'README.md'), 'not a migration');
    const loaded = await loadMigrations(directory);
    assert.deepEqual(loaded.map(item => item.name), ['0001_registry.sql']);
    assert.equal(loaded[0].sql, 'CREATE TABLE registry_test(id int);');
    await symlink(join(directory, '0001_registry.sql'), join(directory, '0002_link.sql'));
    await assert.rejects(() => loadMigrations(directory), /unsafe SQL entry/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('migration runner refuses to remove an already-applied migration', async () => {
  const pool = { async connect() {
    return {
      async query(sql) {
        if (sql.startsWith('SELECT name, checksum')) return { rows: [{ name: '0001_applied.sql', checksum: 'a'.repeat(64) }] };
        return { rows: [] };
      },
      release() {}
    };
  } };
  await assert.rejects(() => runMigrations(pool, []), /Applied migration is missing/);
});
