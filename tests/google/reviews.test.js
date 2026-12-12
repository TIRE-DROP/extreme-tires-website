// Run: node --test tests/google/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../../lib/google/rating');
const KEY = 'TESTKEY-rev-should-never-leak';
function fakeRes() { return { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; }, json() { return JSON.parse(this.body); } }; }
async function call({ origin, method = 'GET', now } = {}) { const res = fakeRes(); await G.reviewsHandler({ method, headers: origin ? { origin } : {} }, res, now); return res; }
const jr = (status, body) => ({ ok: status < 300, status, json: async () => body });
function setup(env, f) { G._reset(); G._resetReviews(); delete process.env.GOOGLE_PLACE_ID; delete process.env.GOOGLE_PLACES_API_KEY; Object.assign(process.env, env);
  const calls = []; G._setFetch(async (u, o) => { calls.push({ u, o }); return f(u, o); }); return calls; }
const REV = (n, stars, txt, extra = {}) => ({ rating: stars, relativePublishTimeDescription: n + ' weeks ago', publishTime: '2026-11-01T00:00:00Z',
  originalText: txt == null ? undefined : { text: txt, languageCode: 'en' }, authorAttribution: { displayName: 'Person ' + n, uri: 'https://www.google.com/maps/contrib/' + n, photoUri: 'https://lh3.googleusercontent.com/' + n },
  googleMapsUri: 'https://www.google.com/maps/reviews/' + n, ...extra });
const BODY = { reviews: [REV(1, 5, 'Great service'), REV(2, 2, 'Slow day'), REV(3, 5, ''), REV(4, 4, null, { text: { text: 'Translated', languageCode: 'en' } }), REV(5, 5, 'x', { authorAttribution: { displayName: 'Bad', uri: 'javascript:alert(1)', photoUri: 'http://x' } })],
  googleMapsLinks: { reviewsUri: 'https://maps/reviews', writeAReviewUri: 'https://g.page/r/x/review' } };

test('returns Google reviews as-is (low stars kept, empty text dropped), attribution, own field mask', async () => {
  const calls = setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(200, BODY));
  const r = await call({ origin: 'https://extremetires.com' }); const j = r.json();
  assert.strictEqual(j.ok, true); assert.strictEqual(j.reviews.length, 4);
  assert.deepStrictEqual(j.reviews.map(v => v.rating), [5, 2, 4, 5]);
  assert.strictEqual(j.reviews[0].author, 'Person 1'); assert.strictEqual(j.reviews[0].url, 'https://www.google.com/maps/reviews/1');
  assert.strictEqual(j.reviews[2].text, 'Translated');
  assert.strictEqual(j.reviews[3].authorUrl, null); assert.strictEqual(j.reviews[3].photo, null);
  assert.strictEqual(j.url, 'https://maps/reviews');
  assert.strictEqual(calls[0].o.headers['X-Goog-FieldMask'], 'reviews,googleMapsUri,googleMapsLinks');
  assert.ok(!r.body.includes(KEY)); assert.strictEqual(r.headers['access-control-allow-origin'], 'https://extremetires.com');
  assert.match(r.headers['cache-control'], /s-maxage=21600/);
});
test('cache: one Google call per 6h; stale value kept on failure', async () => {
  let fail = false; const calls = setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => fail ? jr(500, {}) : jr(200, BODY));
  await call({ now: 0 }); await call({ now: 1000 }); assert.strictEqual(calls.length, 1);
  fail = true; const j = (await call({ now: G.TTL_MS + 1 })).json(); assert.strictEqual(j.ok, true); assert.strictEqual(j.stale, true);
});
test('no key / no reviews / error -> ok:false, never fake text', async () => {
  setup({}, () => jr(200, BODY)); assert.strictEqual((await call()).json().reason, 'not_configured');
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(200, { reviews: [] })); assert.strictEqual((await call()).json().ok, false);
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(403, { e: KEY })); const r = await call(); assert.strictEqual(r.json().ok, false); assert.ok(!r.body.includes(KEY));
});
test('CORS + methods', async () => {
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(200, BODY));
  assert.strictEqual((await call({ origin: 'https://evil.example.com' })).headers['access-control-allow-origin'], undefined);
  assert.strictEqual((await call({ method: 'OPTIONS', origin: 'https://extremetires.com' })).statusCode, 204);
  assert.strictEqual((await call({ method: 'POST' })).statusCode, 405);
});
