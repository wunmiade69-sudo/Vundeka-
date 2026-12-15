export class CloudflareKvCacheAdapter {
  constructor(namespace) {
    if (!namespace || typeof namespace.get !== "function" || typeof namespace.put !== "function" || typeof namespace.delete !== "function") {
      throw new TypeError("Cloudflare KV namespace binding is required");
    }
    this.namespace = namespace;
  }
  get(key) { return this.namespace.get(key); }
  set(key, value, ttlSeconds) {
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 60) throw new RangeError("Cloudflare KV requires expirationTtl of at least 60 seconds");
    return this.namespace.put(key, value, { expirationTtl: ttlSeconds });
  }
  delete(key) { return this.namespace.delete(key); }
}
