import { JsonCache, MemoryCacheAdapter } from "./cache.mjs";
import { CloudflareKvCacheAdapter } from "./cache-cloudflare-kv.mjs";
import { SupabasePostgresCacheAdapter } from "./cache-supabase.mjs";
import { RedisCacheAdapter } from "./cache-redis.mjs";

export function createRegistryCache(config = {}, dependencies = {}) {
  const provider = config.provider ?? "memory";
  let adapter;
  switch (provider) {
    case "memory":
      adapter = dependencies.memory ?? new MemoryCacheAdapter();
      break;
    case "cloudflare-kv":
      adapter = new CloudflareKvCacheAdapter(dependencies.cloudflareKv);
      break;
    case "supabase":
      adapter = new SupabasePostgresCacheAdapter({
        url: config.supabaseUrl,
        serviceRoleKey: config.supabaseServiceRoleKey,
        table: config.supabaseTable,
        fetchImpl: dependencies.fetch
      });
      break;
    case "redis":
      adapter = new RedisCacheAdapter(dependencies.redis);
      break;
    default:
      throw new Error(`Unsupported Vundeka cache provider: ${provider}`);
  }
  return new JsonCache(adapter, { prefix: config.prefix ?? "vundeka:" });
}
