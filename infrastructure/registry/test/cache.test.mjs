import test from "node:test";
import assert from "node:assert/strict";
import { JsonCache, MemoryCacheAdapter } from "../cache.mjs";
import { CloudflareKvCacheAdapter } from "../cache-cloudflare-kv.mjs";
import { SupabasePostgresCacheAdapter, SUPABASE_CACHE_MIGRATION } from "../cache-supabase.mjs";
import { RedisCacheAdapter } from "../cache-redis.mjs";
import { createRegistryCache } from "../cache-provider.mjs";

test("JSON cache serializes values, expires keys and removes malformed entries", async () => {
  let now = 1000;
  const adapter = new MemoryCacheAdapter({ now: () => now });
  const cache = new JsonCache(adapter);
  await cache.set("packages:react", { name: "react" }, 2);
  assert.deepEqual(await cache.get("packages:react"), { name: "react" });
  now += 2001;
  assert.equal(await cache.get("packages:react"), null);
  await adapter.set("vundeka:bad", "{", 30);
  assert.equal(await cache.get("bad"), null);
  await assert.rejects(() => cache.set("../escape", {}, 10), /Invalid cache key/);
});

test("Cloudflare KV adapter passes TTL and delete to namespace", async () => {
  const calls = [];
  const namespace = {
    async get(k) { calls.push(["get", k]); return null; },
    async put(...args) { calls.push(["put", ...args]); },
    async delete(k) { calls.push(["delete", k]); }
  };
  const adapter = new CloudflareKvCacheAdapter(namespace);
  await adapter.set("k", "v", 60);
  await assert.rejects(() => adapter.set("short", "v", 30), /at least 60 seconds/);
  await adapter.get("k");
  await adapter.delete("k");
  assert.deepEqual(calls[0], ["put", "k", "v", { expirationTtl: 60 }]);
});

test("Supabase cache uses server-side service role and upsert semantics", async () => {
  const calls = [];
  const adapter = new SupabasePostgresCacheAdapter({
    url: "https://example.supabase.co", serviceRoleKey: "s".repeat(32),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init.method === "POST") return { ok: true, status: 201 };
      if (init.method === "DELETE") return { ok: true, status: 204 };
      return { ok: true, status: 200, async json() { return [{ value: { ok: true }, expires_at: new Date(Date.now() + 60_000).toISOString() }]; } };
    }
  });
  assert.deepEqual(JSON.parse(await adapter.get("k")), { ok: true });
  await adapter.set("k", JSON.stringify({ ok: true }), 60);
  await adapter.delete("k");
  assert.equal(calls[1].init.method, "POST");
  assert.match(calls[1].init.headers.Prefer, /resolution=merge-duplicates/);
  assert.match(SUPABASE_CACHE_MIGRATION, /ENABLE ROW LEVEL SECURITY/);
});

test("Redis adapter uses expiring set", async () => {
  const calls = [];
  const adapter = new RedisCacheAdapter({
    async get(k) { return k; },
    async set(...args) { calls.push(args); },
    async del(k) { calls.push(["del", k]); }
  });
  await adapter.set("k", "v", 30);
  assert.deepEqual(calls[0], ["k", "v", { EX: 30 }]);
});

test("provider factory selects a configured provider and rejects unknown providers", async () => {
  const cache = createRegistryCache({ provider: "memory" });
  await cache.set("health", { ok: true }, 10);
  assert.deepEqual(await cache.get("health"), { ok: true });
  assert.throws(() => createRegistryCache({ provider: "unknown" }), /Unsupported/);
});
