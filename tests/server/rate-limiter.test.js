import { describe, expect, it } from 'vitest';
import { SlidingWindowRateLimiter } from '../../server/rate-limiter.js';

describe('SlidingWindowRateLimiter', () => {
  it('limits each key and resets after the window', () => {
    let now = 0;
    const limiter = new SlidingWindowRateLimiter({
      limit: 2,
      windowMs: 1000,
      now: () => now
    });
    expect(limiter.consume('one').allowed).toBe(true);
    expect(limiter.consume('one').allowed).toBe(true);
    expect(limiter.consume('one').allowed).toBe(false);
    expect(limiter.consume('two').allowed).toBe(true);
    now = 1001;
    expect(limiter.consume('one').allowed).toBe(true);
  });
});
