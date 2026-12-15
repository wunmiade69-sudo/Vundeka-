const TABLE = /^[a-z_][a-z0-9_]{0,62}$/;

export class SupabasePostgresCacheAdapter {
  constructor({ url, serviceRoleKey, table = "vundeka_cache", fetchImpl = fetch }) {
    if (typeof url !== "string" || !/^https:\/\/[a-z0-9.-]+$/i.test(url)) throw new TypeError("A valid Supabase project URL is required");
    if (typeof serviceRoleKey !== "string" || serviceRoleKey.length < 20) throw new TypeError("Supabase service-role key is required");
    if (!TABLE.test(table)) throw new TypeError("Invalid cache table name");
    if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");
    this.url = url.replace(/\/$/, "");
    this.key = serviceRoleKey;
    this.table = table;
    this.fetch = fetchImpl;
  }
  headers(extra = {}) {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, "Content-Type": "application/json", ...extra };
  }
  async get(key) {
    const query = new URLSearchParams({ select: "value,expires_at", key: `eq.${key}`, limit: "1" });
    const response = await this.fetch(`${this.url}/rest/v1/${this.table}?${query}`, { headers: this.headers() });
    if (!response.ok) throw new Error(`Supabase cache read failed: HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const item = rows[0];
    if (Date.parse(item.expires_at) <= Date.now()) {
      await this.delete(key);
      return null;
    }
    return typeof item.value === "string" ? item.value : JSON.stringify(item.value);
  }
  async set(key, value, ttlSeconds) {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const query = new URLSearchParams({ on_conflict: "key" });
    const response = await this.fetch(`${this.url}/rest/v1/${this.table}?${query}`, {
      method: "POST",
      headers: this.headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify({ key, value, expires_at: expiresAt })
    });
    if (!response.ok) throw new Error(`Supabase cache write failed: HTTP ${response.status}`);
  }
  async delete(key) {
    const query = new URLSearchParams({ key: `eq.${key}` });
    const response = await this.fetch(`${this.url}/rest/v1/${this.table}?${query}`, { method: "DELETE", headers: this.headers() });
    if (!response.ok) throw new Error(`Supabase cache delete failed: HTTP ${response.status}`);
  }
}

export const SUPABASE_CACHE_MIGRATION = `CREATE TABLE IF NOT EXISTS public.vundeka_cache (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vundeka_cache_expires_at_idx ON public.vundeka_cache (expires_at);
ALTER TABLE public.vundeka_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vundeka_cache FROM anon, authenticated;
GRANT ALL ON public.vundeka_cache TO service_role;`;
