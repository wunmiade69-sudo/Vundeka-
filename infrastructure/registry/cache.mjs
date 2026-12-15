const KEY = /^[a-zA-Z0-9:_./-]{1,240}$/;

export function validateCacheInput(key, ttlSeconds) {
  if (typeof key !== "string" || !KEY.test(key) || key.includes("..")) throw new TypeError("Invalid cache key");
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 31_536_000) throw new RangeError("Invalid cache TTL");
}

export class JsonCache {
  constructor(adapter, { prefix = "vundeka:" } = {}) {
    if (!adapter || !["get", "set", "delete"].every(method => typeof adapter[method] === "function")) {
      throw new TypeError("Cache adapter must implement get, set and delete");
    }
    if (typeof prefix !== "string" || !/^[a-zA-Z0-9:_-]{1,80}$/.test(prefix)) throw new TypeError("Invalid cache prefix");
    this.adapter = adapter;
    this.prefix = prefix;
  }

  async get(key) {
    validateCacheInput(key, 1);
    const raw = await this.adapter.get(this.prefix + key);
    if (raw == null) return null;
    try { return JSON.parse(raw); }
    catch { await this.adapter.delete(this.prefix + key); return null; }
  }

  async set(key, value, ttlSeconds) {
    validateCacheInput(key, ttlSeconds);
    const raw = JSON.stringify(value);
    if (raw === undefined) throw new TypeError("Cache value must be JSON serializable");
    await this.adapter.set(this.prefix + key, raw, ttlSeconds);
  }

  delete(key) {
    validateCacheInput(key, 1);
    return this.adapter.delete(this.prefix + key);
  }

  async remember(key, ttlSeconds, loader) {
    const cached = await this.get(key);
    if (cached !== null) return cached;
    if (typeof loader !== "function") throw new TypeError("Cache loader must be a function");
    const value = await loader();
    await this.set(key, value, ttlSeconds);
    return value;
  }
}

export class MemoryCacheAdapter {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.values = new Map(); }
  async get(key) {
    const item = this.values.get(key);
    if (!item) return null;
    if (item.expiresAt <= this.now()) { this.values.delete(key); return null; }
    return item.value;
  }
  async set(key, value, ttlSeconds) { this.values.set(key, { value, expiresAt: this.now() + ttlSeconds * 1000 }); }
  async delete(key) { this.values.delete(key); }
}
