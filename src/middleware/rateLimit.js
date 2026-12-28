export function createRateLimiter({ windowMs = 60_000, maxRequests = 120, maxEntries = 10_000 } = {}) {
  const buckets = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [ip, list] of buckets) {
      const keep = list.filter((t) => t > cutoff);
      if (keep.length) buckets.set(ip, keep);
      else buckets.delete(ip);
    }
  }, windowMs);
  if (typeof timer.unref === 'function') timer.unref();

  return function rateLimit(req, res, next) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const list = (buckets.get(ip) || []).filter((t) => t > cutoff);
    if (list.length >= maxRequests) {
      return res.status(429).json({ error: 'RATE_LIMITED', message: 'Too many requests.' });
    }
    if (!buckets.has(ip) && buckets.size >= maxEntries) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
    list.push(now);
    buckets.set(ip, list);
    return next();
  };
}
