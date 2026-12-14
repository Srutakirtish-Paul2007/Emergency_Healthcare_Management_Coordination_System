/**
 * Lightweight in-memory sliding-window rate limiter for GPS telemetry ingestion.
 */
function createRateLimiter({ windowMs = 10000, maxRequests = 30 } = {}) {
  const hits = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const key =
      (req.user?.id ? `user:${req.user.id}` : req.ip || 'anon') +
      `:${req.body?.ambulanceId || 'all'}`;

    const timestamps = hits.get(key) || [];
    const valid = timestamps.filter((ts) => now - ts < windowMs);

    if (valid.length >= maxRequests) {
      return res.status(429).json({
        message: 'Too many GPS updates. Please slow down telemetry frequency.',
      });
    }

    valid.push(now);
    hits.set(key, valid);

    // Occasional cleanup to prevent unbounded memory growth
    if (hits.size > 5000) {
      for (const [k, list] of hits.entries()) {
        if (list.every((ts) => now - ts >= windowMs)) {
          hits.delete(k);
        }
      }
    }

    return next();
  };
}

module.exports = { createRateLimiter };
