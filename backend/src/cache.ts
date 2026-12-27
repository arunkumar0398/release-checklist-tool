interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TtlCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private version = 0;

  constructor(private readonly defaultTtlMs = 5000) {}

  getVersion(): number {
    return this.version;
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = this.defaultTtlMs): void {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  setIfVersion<T>(
    key: string,
    value: T,
    expectedVersion: number,
    ttlMs = this.defaultTtlMs,
  ): boolean {
    if (this.version !== expectedVersion) {
      return false;
    }
    this.set(key, value, ttlMs);
    return true;
  }

  invalidate(key: string): void {
    this.version += 1;
    this.store.delete(key);
  }

  clear(): void {
    this.version += 1;
    this.store.clear();
  }
}
