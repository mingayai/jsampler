export class SlidingWindowRateLimiter {
  constructor({ limit = 5, windowMs = 60 * 60 * 1000, now = () => Date.now() } = {}) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.entries = new Map();
  }

  consume(key) {
    const currentTime = this.now();
    const cutoff = currentTime - this.windowMs;
    const recent = (this.entries.get(key) ?? []).filter((time) => time > cutoff);
    if (recent.length >= this.limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((recent[0] + this.windowMs - currentTime) / 1000))
      };
    }
    recent.push(currentTime);
    this.entries.set(key, recent);
    return { allowed: true, remaining: this.limit - recent.length };
  }

  clear() {
    this.entries.clear();
  }
}
