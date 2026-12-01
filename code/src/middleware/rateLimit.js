'use strict';

const ApiError = require('../utils/ApiError');

/**
 * Small in-memory fixed-window rate limiter (single API process).
 * For several processes behind a load balancer, move the counters to a shared store (e.g. Redis).
 *
 * @param {object} o
 *   windowMs   window length
 *   max        allowed counted requests per key per window
 *   key        (req) => string            what to count by (IP, IP + email, …)
 *   countIf    (res) => boolean           which responses count (default: all)
 *   resetIf    (res) => boolean           responses that clear the counter (e.g. a successful login)
 *   code, message                          error returned with HTTP 429
 */
function rateLimit({ windowMs, max, key, countIf = () => true, resetIf = () => false, code = 'TOO_MANY_REQUESTS', message }) {
  const hits = new Map(); // key -> { count, resetAt }

  // Drop expired entries now and then so memory stays bounded.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, Math.min(windowMs, 60000));
  sweep.unref();

  return function limiter(req, res, next) {
    const k = key(req);
    const now = Date.now();
    let entry = hits.get(k);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(k, entry);
    }
    if (entry.count >= max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      throw new ApiError(429, code, message || `Too many requests. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`);
    }
    res.on('finish', () => {
      if (resetIf(res)) hits.delete(k);
      else if (countIf(res)) entry.count += 1;
    });
    next();
  };
}

module.exports = { rateLimit };
