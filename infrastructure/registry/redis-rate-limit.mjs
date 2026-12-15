const SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return { count, ttl }
`;

const SAFE_KEY = /^[a-zA-Z0-9:_-]{1,180}$/;

export class RedisRateLimiter {
  constructor(client, { prefix = "vundeka:rl:" } = {}) {
    if (!client || typeof client.eval !== "function") throw new TypeError("A Redis v4-compatible client is required");
    if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(prefix)) throw new TypeError("Invalid rate-limit prefix");
    this.client = client;
    this.prefix = prefix;
  }

  async consume(key, { limit, windowMs }) {
    if (typeof key !== "string" || !SAFE_KEY.test(key)) throw new TypeError("Invalid rate-limit key");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000_000) throw new RangeError("Invalid limit");
    if (!Number.isSafeInteger(windowMs) || windowMs < 100 || windowMs > 86_400_000) throw new RangeError("Invalid window");
    const result = await this.client.eval(SCRIPT, {
      keys: [this.prefix + key],
      arguments: [String(windowMs)]
    });
    if (!Array.isArray(result) || result.length !== 2) throw new Error("Invalid Redis rate-limit response");
    const count = Number(result[0]);
    const resetMs = Number(result[1]);
    if (!Number.isSafeInteger(count) || !Number.isFinite(resetMs)) throw new Error("Invalid Redis rate-limit values");
    return { allowed: count <= limit, limit, remaining: Math.max(0, limit - count), resetMs: Math.max(0, resetMs) };
  }
}

export { SCRIPT as REDIS_RATE_LIMIT_SCRIPT };
