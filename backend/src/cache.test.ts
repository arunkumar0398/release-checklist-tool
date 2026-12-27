import { describe, expect, it, vi } from 'vitest';
import { TtlCache } from './cache.js';

describe('TtlCache versioning and expiry', () => {
  it('rejects stale setIfVersion after a mutation invalidates the cache', () => {
    const cache = new TtlCache(5000);
    const readVersion = cache.getVersion();

    // Concurrent mutation invalidates cache while read was in-flight
    cache.invalidate('releases:all');

    const stored = cache.setIfVersion('releases:all', ['stale-data'], readVersion);
    expect(stored).toBe(false);
    expect(cache.get('releases:all')).toBeUndefined();
  });

  it('increments version on concurrent invalidations and clear()', () => {
    const cache = new TtlCache(5000);
    const v0 = cache.getVersion();

    cache.set('k1', 'v1');
    cache.invalidate('k1');
    const v1 = cache.getVersion();
    expect(v1).toBeGreaterThan(v0);

    cache.set('k2', 'v2');
    cache.clear();
    const v2 = cache.getVersion();
    expect(v2).toBeGreaterThan(v1);
    expect(cache.get('k2')).toBeUndefined();
    expect(cache.setIfVersion('k2', 'stale', v1)).toBe(false);
  });

  it('expires entries after TTL elapses', () => {
    vi.useFakeTimers();
    try {
      const cache = new TtlCache(1000);
      cache.set('k1', 'fresh', 1000);
      expect(cache.get('k1')).toBe('fresh');

      vi.advanceTimersByTime(1001);
      expect(cache.get('k1')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
