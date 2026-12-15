export class RedisCacheAdapter {
  constructor(client) {
    if (!client || typeof client.get !== "function" || typeof client.set !== "function" || typeof client.del !== "function") {
      throw new TypeError("Redis client must implement get, set and del");
    }
    this.client = client;
  }
  get(key) { return this.client.get(key); }
  async set(key, value, ttlSeconds) {
    await this.client.set(key, value, { EX: ttlSeconds });
  }
  async delete(key) { await this.client.del(key); }
}
