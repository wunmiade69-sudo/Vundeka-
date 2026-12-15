# Vundeka Registry Cache Providers

The registry cache is an optional acceleration layer for public, non-authoritative data such as package search results, package metadata, README renderings and version-list responses. Never cache authorization decisions, upload capabilities, signing keys, publisher ownership, security scan verdicts as authoritative facts, or mutable package write state.

## Provider selection
Use `createRegistryCache({ provider, prefix, ...config }, dependencies)`. Supported providers:

- `cloudflare-kv`: pass a Cloudflare Workers KV namespace as `dependencies.cloudflareKv`.
- `supabase`: provide `supabaseUrl` and `supabaseServiceRoleKey`; apply `SUPABASE_CACHE_MIGRATION` in the Supabase SQL editor/migration pipeline. The service-role key must remain server-side only.
- `redis`: pass a Redis v4-compatible client as `dependencies.redis`.
- `memory`: local development and single-process tests only; never a shared production cache.

All providers implement the same asynchronous JSON cache contract: `get`, `set`, `delete`, and `remember`.

## Provider behavior and trade-offs
Cloudflare Workers KV is globally distributed and eventually consistent. Use short TTLs for catalogue data and do not rely on immediate global invalidation. Supabase uses PostgreSQL/PostgREST and is convenient when the application already operates Supabase, but it consumes database capacity and is not a substitute for a dedicated high-throughput cache. Redis is suitable for low-latency shared caching and atomic rate limiting. Memory is not shared across replicas.

## Security and failure policy
Keep all credentials server-side. Never expose Supabase service-role keys, Redis credentials, or Cloudflare API tokens in browser bundles. Cache failures should fall back to authoritative reads for ordinary catalogue GET requests, with bounded timeouts and metrics. Cache writes are best-effort. Cache must never be the sole persistence layer. Rate limiting remains a separate control and must fail closed on security-sensitive endpoints when its configured distributed backend is unavailable.

## Supabase SQL
The adapter exports `SUPABASE_CACHE_MIGRATION` for a dedicated `vundeka_cache` table. Enable RLS, deny anonymous/authenticated roles, and grant access only to the service role. Configure scheduled cleanup for expired rows (or a bounded cleanup job); expiry is checked on read but expired rows are not synchronously vacuumed by the adapter.
