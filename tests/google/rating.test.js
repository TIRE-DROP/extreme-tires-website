// Run: node --test tests/google/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../../lib/google/rating');
const KEY = 'TESTKEY-abc123-should-never-leak';

function fakeRes() { return { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; }, json() { return JSON.parse(this.body); } }; }
async function call({ origin, method = 'GET', now } = {}) {
  const req = { method, url: '/api/google-rating/', headers: origin ? { origin } : {} };
  const res = fakeRes(); await G.handler(req, res, now); return res;
}
const jr = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
function setup(env, fetchImpl) {
  G._reset(); delete process.env.GOOGLE_PLACE_ID; delete process.env.GOOGLE_PLACES_API_KEY; Object.assign(process.env, env);
  const calls = []; G._setFetch(async (url, opt) => { calls.push({ url, opt }); return fetchImpl(url, opt, calls.length); }); return calls;
}
const DETAILS = { rating: 4.83, userRatingCount: 1412, googleMapsUri: 'https://maps.google.com/?cid=1', googleMapsLinks: { reviewsUri: 'https://www.google.com/maps/place//data=reviews', writeAReviewUri: 'https://g.page/r/x/review' } };

test('happy path: live rating, count, reviews url, cache headers, key never returned', async () => {
  const calls = setup({ GOOGLE_PLACES_API_KEY: KEY }, url => url.includes('searchText') ? jr(200, { places: [{ id: 'PID1' }] }) : jr(200, DETAILS));
  const r = await call({ origin: 'https://extremetires.com' }); const j = r.json();
  assert.strictEqual(j.ok, true); assert.strictEqual(j.rating, 4.8); assert.strictEqual(j.count, 1412);
  assert.strictEqual(j.url, DETAILS.googleMapsLinks.reviewsUri); assert.ok(j.updatedAt);
  assert.match(r.headers['cache-control'], /s-maxage=21600/); assert.match(r.headers['cache-control'], /stale-while-revalidate/);
  assert.strictEqual(r.headers['access-control-allow-origin'], 'https://extremetires.com');
  assert.ok(!r.body.includes(KEY));
  assert.strictEqual(calls[1].opt.headers['X-Goog-FieldMask'], 'rating,userRatingCount,googleMapsUri,googleMapsLinks');
  assert.ok(calls[1].url.endsWith('/places/PID1'));
});

test('memory cache: second call within 6h makes no Google request', async () => {
  const calls = setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'PIDENV' }, () => jr(200, DETAILS));
  await call({ now: 1000 }); await call({ now: 1000 + 3600e3 });
  assert.strictEqual(calls.length, 1); assert.ok(calls[0].url.endsWith('/places/PIDENV'));
  await call({ now: 1000 + G.TTL_MS + 1 }); assert.strictEqual(calls.length, 2);
});

test('falls back to googleMapsUri when reviewsUri missing', async () => {
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(200, { rating: 4.7, userRatingCount: 9, googleMapsUri: 'https://maps.google.com/?cid=9' }));
  assert.strictEqual((await call()).json().url, 'https://maps.google.com/?cid=9');
});

test('graceful fallback: Google 403 -> {ok:false}, no number, short cache', async () => {
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(403, { error: { message: 'denied ' + KEY } }));
  const r = await call(); const j = r.json();
  assert.strictEqual(j.ok, false); assert.strictEqual(j.rating, undefined); assert.ok(!r.body.includes(KEY));
  assert.match(r.headers['cache-control'], /s-maxage=300/);
});

test('fallback keeps last good LIVE value (marked stale) after a later failure', async () => {
  let fail = false; setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => fail ? jr(500, {}) : jr(200, DETAILS));
  await call({ now: 0 }); fail = true; const j = (await call({ now: G.TTL_MS + 5 })).json();
  assert.strictEqual(j.ok, true); assert.strictEqual(j.stale, true); assert.strictEqual(j.count, 1412);
});

test('missing key / bad data / network error -> ok:false', async () => {
  setup({}, () => jr(200, DETAILS)); assert.strictEqual((await call()).json().reason, 'not_configured');
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(200, { rating: 0 })); assert.strictEqual((await call()).json().ok, false);
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => { throw new Error('ECONNRESET'); }); assert.strictEqual((await call()).json().ok, false);
});

test('CORS: allows store + myshopify/shopifypreview, refuses others; OPTIONS 204; POST 405', async () => {
  setup({ GOOGLE_PLACES_API_KEY: KEY, GOOGLE_PLACE_ID: 'P' }, () => jr(200, DETAILS));
  for (const o of ['https://www.extremetires.com', 'https://yte3rp-um.myshopify.com', 'https://abc123.shopifypreview.com'])
    assert.strictEqual((await call({ origin: o })).headers['access-control-allow-origin'], o);
  assert.strictEqual((await call({ origin: 'https://evil.example.com' })).headers['access-control-allow-origin'], undefined);
  assert.strictEqual((await call({ origin: 'https://myshopify.com.evil.com' })).headers['access-control-allow-origin'], undefined);
  assert.strictEqual((await call({ method: 'OPTIONS', origin: 'https://extremetires.com' })).statusCode, 204);
  assert.strictEqual((await call({ method: 'POST' })).statusCode, 405);
});
