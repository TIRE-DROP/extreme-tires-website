// Dec 24 2026: search crawlers get a higher per-IP rate limit than shoppers.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../../lib/wheelpros/core');
const req = (ip, ua) => ({ headers: { 'x-forwarded-for': ip, 'user-agent': ua || 'Mozilla/5.0' } });

test('shopper IP is limited after 90 calls a minute', () => {
  C._resetRateLimit(); const now = 1e12;
  for (let i = 0; i < 90; i++) assert.strictEqual(C.rateLimited(req('9.9.9.1'), now), 0);
  assert.ok(C.rateLimited(req('9.9.9.1'), now) > 0);
});
test('Googlebot gets up to 600 calls a minute', () => {
  C._resetRateLimit(); const now = 1e12, ua = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
  for (let i = 0; i < 600; i++) assert.strictEqual(C.rateLimited(req('66.249.66.1', ua), now), 0);
  assert.ok(C.rateLimited(req('66.249.66.1', ua), now) > 0);
});
