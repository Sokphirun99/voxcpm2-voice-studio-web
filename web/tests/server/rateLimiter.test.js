/**
 * @fileoverview Unit tests for the bounded per-client sliding-window rate limiter.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../../server/rateLimiter.js';

test('rate limiter bounds tracked buckets and evicts least-recently-used keys at capacity', () => {
  let now = 10_000;
  const limiter = createRateLimiter({
    windowMs: 1_000,
    maxRequests: 1,
    maxTrackedKeys: 2,
    nowFn: () => now,
  });

  assert.equal(limiter.check('client-a').allowed, true);
  assert.equal(limiter.check('client-b').allowed, true);

  // Touch A so B becomes the least-recently-used bucket.
  now += 10;
  const aBlocked = limiter.check('client-a');
  assert.equal(aBlocked.allowed, false);
  assert.equal(aBlocked.retryAfterSeconds, 1);

  now += 10;
  assert.equal(limiter.check('client-c').allowed, true);
  // B was evicted, so a fresh B request is allowed and evicts the next least-recently-used A.
  now += 10;
  assert.equal(limiter.check('client-b').allowed, true);
  assert.equal(limiter.check('client-c').allowed, false);
  assert.equal(limiter.check('client-a').allowed, true);
});

test('rate limiter removes expired buckets before enforcing the tracked key ceiling', () => {
  let now = 50_000;
  const limiter = createRateLimiter({
    windowMs: 1_000,
    maxRequests: 1,
    maxTrackedKeys: 2,
    nowFn: () => now,
  });

  assert.equal(limiter.check('old-a').allowed, true);
  assert.equal(limiter.check('old-b').allowed, true);

  now += 5_000;
  assert.equal(limiter.check('fresh-a').allowed, true);
  assert.equal(limiter.check('fresh-b').allowed, true);
  assert.equal(limiter.check('fresh-a').allowed, false);
  assert.equal(limiter.check('fresh-b').allowed, false);
});
