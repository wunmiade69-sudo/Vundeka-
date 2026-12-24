import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

const LOCK_ID = "731928406";
const NAME = /^[0-9]{4,}_[a-z0-9_]+\.sql$/;

export function migrationChecksum(sql) {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

export async function loadMigrations(directory) {
  if (typeof directory !== 'string' || !directory.trim()) throw new TypeError('Migration directory is required.');
  const absolute = resolve(directory);
  const info = await lstat(absolute);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new TypeError('Migration path must be a real directory.');
  const canonical = await realpath(absolute);
  const entries = await readdir(canonical, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (!entry.name.endsWith('.sql')) continue;
    if (!entry.isFile() || !NAME.test(entry.name)) throw new TypeError('Migration directory contains an unsafe SQL entry.');
    const path = join(canonical, entry.name);
    const fileInfo = await lstat(path);
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size > 1024 * 1024) {
      throw new TypeError('Migration files must be regular files no larger than 1 MiB.');
    }
    files.push({ name: entry.name, sql: await readFile(path, 'utf8') });
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

export async function runMigrations(pool, migrations) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required");
  if (!Array.isArray(migrations)) throw new TypeError("Migrations must be an array");

  const ordered = [...migrations].sort((a, b) => a.name.localeCompare(b.name));
  const seen = new Set();
  for (const item of ordered) {
    if (!item || typeof item.name !== "string" || !NAME.test(item.name) || typeof item.sql !== "string" || !item.sql.trim()) {
      throw new TypeError("Each migration requires a safe numbered .sql name and non-empty SQL");
    }
    if (seen.has(item.name)) throw new Error(`Duplicate migration: ${item.name}`);
    seen.add(item.name);
  }

  const client = await pool.connect();
  const applied = [];
  let locked = false;
  try {
    await client.query("SELECT pg_advisory_lock($1::bigint)", [LOCK_ID]);
    locked = true;
    await client.query(`CREATE TABLE IF NOT EXISTS vundeka_schema_migrations (
      name text PRIMARY KEY,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);

    const existing = await client.query("SELECT name, checksum FROM vundeka_schema_migrations ORDER BY name");
    const known = new Map(existing.rows.map(row => [row.name, row.checksum.trim()]));
    for (const name of known.keys()) {
      if (!seen.has(name)) throw new Error(`Applied migration is missing from the migration directory: ${name}`);
    }

    for (const migration of ordered) {
      const checksum = migrationChecksum(migration.sql);
      if (known.has(migration.name)) {
        if (known.get(migration.name) !== checksum) throw new Error(`Applied migration was modified: ${migration.name}`);
        continue;
      }

      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO vundeka_schema_migrations(name, checksum) VALUES ($1, $2)",
          [migration.name, checksum]
        );
        await client.query("COMMIT");
        applied.push(migration.name);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    return { applied, current: ordered.length };
  } finally {
    if (locked) {
      try { await client.query("SELECT pg_advisory_unlock($1::bigint)", [LOCK_ID]); } catch {}
    }
    client.release();
  }
}
