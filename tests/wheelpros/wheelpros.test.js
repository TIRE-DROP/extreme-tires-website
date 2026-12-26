process.env.MARKET_PRICES = 'off'; // no live other-site price lookups in unit tests
process.env.WHEELPROS_SHOW_PRICES = '1'; // these tests check the price rules; the Dec 16 2026 call-for-price default has its own tests at the end
// Run: node --test tests/wheelpros/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../../lib/wheelpros/core');
const H = require('../../lib/wheelpros/handlers');

const NIP = 123.45; // distinctive cost value that must never appear in any response
function fakeRes() {
  return { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; this.done = true; },
    json() { return JSON.parse(this.body); } };
}
async function call(handler, url, { origin, method = 'GET', ip = '1.1.1.1' } = {}) {
  const req = { method, url, headers: { 'x-forwarded-for': ip, ...(origin ? { origin } : {}) } };
  const res = fakeRes(); await handler(req, res); return res;
}
function withEnv(env, fn) {
  return async () => {
    const keys = ['WHEELPROS_USERNAME', 'WHEELPROS_PASSWORD', 'WHEELPROS_COMPANY', 'WHEELPROS_CUSTOMER', 'WHEELPROS_MARKUP_PCT', 'WHEELPROS_ALLOWED_ORIGINS', 'WHEELPROS_MOCK', 'WHEEL_SIZE_OFF', 'WHEEL_SIZE_URL'];
    const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
    keys.forEach(k => delete process.env[k]); Object.assign(process.env, env);
    C._resetToken(); C._resetRateLimit();
    try { await fn(); } finally { keys.forEach(k => { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }); C._setFetch((...a) => fetch(...a)); C._resetToken(); }
  };
}
const jsonResp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const rawWheel = (sku, prices) => ({ sku, skuType: 'WHEEL', title: 'T', brand: { code: 'AB', description: 'Asanti Black', parent: 'Asanti' },
  inventory: { type: 'ST', localStock: 0, globalStock: 38 }, properties: { model: 'ABL-12', offset: '35.0', boltPattern: '5X112', finish: 'GLOSS BLACK', width: '10.50', diameter: '22.00', dealerCost: String(NIP), nipPrice: NIP },
  prices, images: [{ imageUrlMedium: 'https://media.wheelpros.com/m.png', imageUrlLarge: 'https://media.wheelpros.com/l.png' }] });
const P = (msrp, nip, map) => ({ msrp: [{ currencyAmount: msrp, currencyCode: 'USD' }], nip: [{ currencyAmount: nip, currencyCode: 'USD' }], map: [{ currencyAmount: map, currencyCode: 'USD' }] });
const assertNoCost = s => { assert.ok(!/nip/i.test(s), 'nip key leaked: ' + s.slice(0, 200)); assert.ok(!s.includes(String(NIP)), 'cost value leaked'); assert.ok(!/cost/i.test(s), 'cost key leaked'); };

// ---------- price rules ----------
const A = require('../../lib/wheelpros/atd');
A._setData({ items: [] }); // the Wheel Pros tests run without ATD wheels mixed in

test('price: markup set -> max(MAP, cost*(1+m))', () => {
  assert.deepStrictEqual(C.computePrice(P('398', '100', '270'), 20), { display: 270, label: 'each', map: 270, msrp: 398 });
  assert.strictEqual(C.computePrice(P('398', '300', '270'), 20).display, 360);
  assert.strictEqual(C.computePrice(P('398', '100', null), 25).display, 125);
  assert.strictEqual(C.computePrice(P('398', '100', '270'), 0).display, 270);
  // wheels show the list price (same as tiredroponline.com), never under MAP
  assert.strictEqual(C.computePrice(P('398', '100', '270'), 30, true).display, 398);
  assert.strictEqual(C.computePrice(P('398', '100', '420'), 30, true).display, 420);
  assert.strictEqual(C.computePrice(P(null, '100', null), 30, true).display, 130);
});
test('price: no markup -> MAP, then MSRP, then Call for price', () => {
  assert.strictEqual(C.computePrice(P('398', '100', '270'), null).display, 270);
  assert.strictEqual(C.computePrice(P('398', '100', null), null).display, 398);
  assert.deepStrictEqual(C.computePrice(P(null, '100', null), null), { display: null, label: 'Call for price', map: null, msrp: null });
  assert.deepStrictEqual(C.computePrice(undefined, null), { display: null, label: 'Call for price', map: null, msrp: null });
});
test('price: markup set but no cost falls back to MAP/MSRP', () => {
  assert.strictEqual(C.computePrice(P('398', null, '270'), 30).display, 270);
});
test('price object never contains cost', () => {
  const r = C.computePrice(P('398', String(NIP), '270'), 10);
  assert.deepStrictEqual(Object.keys(r).sort(), ['display', 'label', 'map', 'msrp']);
});
test('stripCost removes cost-like keys deeply', () => {
  const o = C.stripCost({ a: 1, nip: 2, dealerCost: 3, prices: { nip: 4 }, nested: [{ netPrice: 5, ok: 6, cost: 7 }] });
  assert.deepStrictEqual(o, { a: 1, nested: [{ ok: 6 }] });
});

test('search: cost never leaks (upstream returns nip + cost-ish spec fields)', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p', WHEELPROS_MARKUP_PCT: '15' }, async () => {
  const calls = [];
  C._setFetch(async (url, opt) => {
    calls.push(url);
    if (url.endsWith('/auth/v1/authorize')) { const b = JSON.parse(opt.body); assert.deepStrictEqual(Object.keys(b), ['userName', 'password']); return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 }); }
    assert.strictEqual(opt.headers.Authorization, 'Bearer TKN');
    return jsonResp(200, { results: [rawWheel('S1', P('398.0', String(NIP), '270.0')), rawWheel('S2', P('398.0', '900', '270.0'))], totalCount: 2, page: 1, pageSize: 12 });
  });
  const res = await call(H.search, '/api/wheelpros/search/?type=wheel&diameter=22&boltPattern=5X112');
  assert.strictEqual(res.statusCode, 200, res.body);
  assertNoCost(res.body);
  const j = res.json();
  assert.strictEqual(j.items[0].price.display, 270); // Dec 14 2026 size rule: cost + $110 (22") is under MAP, so MAP
  assert.strictEqual(j.items[1].price.display, 1010); // 900 + $110 (22") > MAP
  assert.strictEqual(j.items[0].price.label, 'each, installation included with a set of 4');
  assert.strictEqual(j.items[0].stock.status, 'in_stock');
  assert.ok(j.facets.brand.length && j.facets.diameter.length);
  assert.match(res.headers['cache-control'], /s-maxage=600, stale-while-revalidate=86400/);
  const up = calls.find(u => u.includes('/products/v1/search/wheel'));
  assert.match(up, /company=1000/); assert.match(up, /diameter=22/); assert.match(up, /boltPattern=5X112/);
}));

test('product: cost never leaks from details + pricing', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { token: 'T2' });
    if (url.includes('/pricings/v1/search')) return jsonResp(200, [{ sku: 'S1', prices: P('254.00', String(NIP), null) }]);
    return jsonResp(200, rawWheel('S1', undefined));
  });
  const res = await call(H.product, '/api/wheelpros/product/?sku=S1');
  assert.strictEqual(res.statusCode, 200, res.body); assertNoCost(res.body);
  assert.strictEqual(res.json().item.price.display, Math.round((NIP + 110) * 100) / 100); // no MAP, 22" wheel: cost + $110
  assert.ok(res.json().item.specs.model);
}));

test('mock mode: search returns sample wheels/tires without cost and without credentials', withEnv({}, async () => {
  C._setFetch(async () => { throw new Error('no network in mock'); });
  for (const t of ['wheel', 'tire']) {
    const res = await call(H.search, '/api/wheelpros/search/?type=' + t + '&mock=1');
    assert.strictEqual(res.statusCode, 200, res.body); assertNoCost(res.body);
    const j = res.json(); assert.ok(j.items.length >= 6 && j.items.length <= 12, t + ' count'); assert.strictEqual(j.items[0].image, null);
    for (const i of j.items) { assert.ok(['in_stock', 'low', 'call'].includes(i.stock.status)); assert.ok(['each', 'each, installation included with a set of 4', 'Call for price'].includes(i.price.label)); }
  }
  const prod = await call(H.product, '/api/wheelpros/product/?sku=MOCK-W-FU1&mock=1'); assert.strictEqual(prod.statusCode, 200); assertNoCost(prod.body);
}));
test('wheel size rule (Dec 14 2026): cost + $60/$80/$110/$150 by rim, never under MAP, off switch', () => {
  const W = (pr, rim) => C.computePrice(pr, null, true, { wheel: true, rim });
  assert.strictEqual(W(P('500', '300', null), 18).display, 360);
  assert.strictEqual(W(P('500', '300', null), 20).display, 380);
  assert.strictEqual(W(P('500', '300', null), 22).display, 410);
  assert.strictEqual(W(P('500', '300', null), 24).display, 450);
  assert.strictEqual(W(P('500', '300', null), null).display, 450);
  assert.strictEqual(W(P('500', '300', '480'), 18).display, 480); // MAP floor
  assert.strictEqual(W(P('500', null, '480'), 18).display, 480); // no cost: MAP
  assert.strictEqual(W(P('500', null, null), 18).display, 500); // no cost, no MAP: list
  assert.strictEqual(W(P(null, null, null), 18).label, 'Call for price');
  assert.strictEqual(W(P('500', '300', null), 18).label, 'each, installation included with a set of 4');
  process.env.WHEELPROS_WHEEL_RULE = 'off';
  try { assert.strictEqual(W(P('500', '300', null), 18).display, 500); } finally { delete process.env.WHEELPROS_WHEEL_RULE; }
});
test('mock mode via env WHEELPROS_MOCK=1 with markup still hides cost', withEnv({ WHEELPROS_MOCK: '1', WHEELPROS_MARKUP_PCT: '40' }, async () => {
  const res = await call(H.search, '/api/wheelpros/search/?type=wheel&pageSize=24');
  assert.strictEqual(res.statusCode, 200); assert.ok(!/nip|cost/i.test(res.body));
  const kmc = res.json().items.find(i => i.sku === 'MOCK-W-KM1'); assert.strictEqual(kmc.price.display, 220); // Dec 14 2026 size rule: 160 + $60 (18"), no MAP
}));

// ---------- validation ----------
test('validation: unknown, duplicate and malformed params are rejected', withEnv({ WHEELPROS_MOCK: '1' }, async () => {
  const cases = [
    ['/x?type=wheel&company=1500', 'unknown_param', 'company'],
    ['/x?type=wheel&customer=123', 'unknown_param', 'customer'],
    ['/x?type=wheel&priceType=nip', 'unknown_param', 'priceType'],
    ['/x?type=wheel&brand=a&brand=b', 'duplicate_param', 'brand'],
    ['/x?type=rim', 'invalid_param', 'type'],
    ['/x?type=wheel&pageSize=25', 'invalid_param', 'pageSize'],
    ['/x?type=wheel&boltPattern=5x112%3Cscript%3E', 'invalid_param', 'boltPattern'],
    ['/x?type=wheel&aspectRatio=55', 'param_not_for_type', 'aspectRatio'],
    ['/x?pageSize=12', 'missing_param', 'type'],
  ];
  for (const [u, err, param] of cases) {
    const res = await call(H.search, u);
    assert.strictEqual(res.statusCode, 400, u); assert.deepStrictEqual(res.json(), { error: err, param }, u);
    assert.strictEqual(res.headers['cache-control'], 'no-store');
  }
  assert.strictEqual((await call(H.product, '/x?sku=../../auth')).statusCode, 400);
  assert.strictEqual((await call(H.vehicle, '/x?year=99')).statusCode, 400);
  assert.strictEqual((await call(H.vehicle, '/x?make=Ford')).statusCode, 400);
  assert.strictEqual((await call(H.brands, '/x?type=wheel&page=2')).statusCode, 400);
  assert.strictEqual((await call(H.health, '/x?debug=1')).statusCode, 400);
}));
test('vehicle: returns the right list for the params given (mock)', withEnv({ WHEELPROS_MOCK: '1' }, async () => {
  assert.ok(Array.isArray((await call(H.vehicle, '/x')).json().years));
  assert.ok(Array.isArray((await call(H.vehicle, '/x?year=2020')).json().makes));
  assert.ok((await call(H.vehicle, '/x?year=2020&make=Ford')).json().models.includes('F-150'));
  assert.ok(Array.isArray((await call(H.vehicle, '/x?year=2020&make=Ford&model=F-150')).json().submodels));
}));

// ---------- config / upstream behaviour ----------
test('missing env vars -> 503 not_configured; health reports without secrets', withEnv({}, async () => {
  const r = await call(H.search, '/x?type=wheel'); assert.strictEqual(r.statusCode, 503); assert.deepStrictEqual(r.json(), { error: 'not_configured' });
  const h = await call(H.health, '/x'); assert.strictEqual(h.statusCode, 200);
  assert.deepStrictEqual(h.json(), { configured: false, tokenOk: false, mock: false, markup: false });
}));
test('health never echoes credentials', withEnv({ WHEELPROS_USERNAME: 'secret-user@x.com', WHEELPROS_PASSWORD: 'Sup3rS3cret!' }, async () => {
  C._setFetch(async () => jsonResp(200, { accessToken: 'TOKVALUE123' }));
  const h = await call(H.health, '/x'); const s = h.body;
  assert.deepStrictEqual(h.json(), { configured: true, tokenOk: true, mock: false, markup: false });
  assert.ok(!s.includes('secret-user') && !s.includes('Sup3rS3cret') && !s.includes('TOKVALUE123'));
}));
test('upstream 401 -> re-auth once and retry', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  let auths = 0, searches = 0;
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) { auths++; return jsonResp(200, { accessToken: 'T' + auths }); }
    searches++; return searches === 1 ? jsonResp(401, {}) : jsonResp(200, { searchResults: [], totalCount: 0 });
  });
  const r = await call(H.search, '/x?type=tire'); assert.strictEqual(r.statusCode, 200, r.body); assert.strictEqual(auths, 2); assert.strictEqual(searches, 2);
}));
test('token is cached between requests', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  let auths = 0;
  C._setFetch(async (url) => { if (url.endsWith('/authorize')) { auths++; return jsonResp(200, { accessToken: 'T', expiresIn: 3600 }); } return jsonResp(200, { results: [] }); });
  await call(H.search, '/x?type=wheel'); await call(H.search, '/x?type=wheel&page=2'); assert.strictEqual(auths, 1);
}));
test('upstream errors are not passed through verbatim', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  C._setFetch(async (url) => url.endsWith('/authorize') ? jsonResp(200, { accessToken: 'T' }) : jsonResp(500, { internal: 'stack trace nip=1' }));
  // a tire search: a wheel search that Wheel Pros refuses is answered from the parent site's catalog instead (handlers.js catalogSearch)
  const r = await call(H.search, '/x?type=tire'); assert.strictEqual(r.statusCode, 502); assert.deepStrictEqual(r.json(), { error: 'upstream_error', status: 500 });
}));
test('upstream 200 with a body that is not JSON -> 502 upstream_error (not 500), never cached', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  C._resetMemo();
  C._setFetch(async (url) => url.endsWith('/authorize') ? jsonResp(200, { accessToken: 'T' })
    : { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token < in JSON'); }, text: async () => '<html>' });
  const r = await call(H.product, '/x?sku=ABC123');
  assert.strictEqual(r.statusCode, 502); assert.deepStrictEqual(r.json(), { error: 'upstream_error', status: 502 }); assert.strictEqual(r.headers['cache-control'], 'no-store');
}));

// ---------- CORS ----------
test('CORS: allowed origins get ACAO, others do not', withEnv({ WHEELPROS_MOCK: '1', WHEELPROS_ALLOWED_ORIGINS: 'https://staging.example.com, https://foo.test/' }, async () => {
  const ok = ['https://extremetires.com', 'https://www.extremetires.com', 'https://extrememobiletires.com', 'https://www.extrememobiletires.com', 'https://yte3rp-um.myshopify.com', 'https://abc123.shopifypreview.com', 'https://x.y.shopifypreview.com', 'https://staging.example.com', 'https://foo.test'];
  const no = ['https://evil.com', 'http://extrememobiletires.com', 'https://extrememobiletires.com.evil.com', 'https://extremetires.com.evil.com', 'http://extremetires.com', 'https://evilshopifypreview.com', 'https://shopifypreview.com.evil.io', 'null'];
  for (const o of ok) { const r = await call(H.search, '/x?type=wheel', { origin: o }); assert.strictEqual(r.headers['access-control-allow-origin'], o, o); assert.strictEqual(r.headers.vary, 'Origin'); }
  for (const o of no) { const r = await call(H.search, '/x?type=wheel', { origin: o }); assert.strictEqual(r.headers['access-control-allow-origin'], undefined, o); }
  const pre = await call(H.search, '/x', { origin: ok[0], method: 'OPTIONS' });
  assert.strictEqual(pre.statusCode, 204); assert.strictEqual(pre.headers['access-control-allow-methods'], 'GET, OPTIONS');
  assert.strictEqual((await call(H.search, '/x?type=wheel', { method: 'POST' })).statusCode, 405);
}));

test('rate limit kicks in per IP', withEnv({ WHEELPROS_MOCK: '1' }, async () => {
  let last;
  for (let i = 0; i < 95; i++) last = await call(H.brands, '/x?type=wheel', { ip: '9.9.9.9' });
  assert.strictEqual(last.statusCode, 429); assert.ok(Number(last.headers['retry-after']) > 0);
  assert.strictEqual((await call(H.brands, '/x?type=wheel', { ip: '8.8.8.8' })).statusCode, 200);
}));

// ---------- ATD wheels mixed into the wheel list ----------
test('atd: paging plan lines up with Wheel Pros pages', () => {
  assert.deepStrictEqual(A.plan(1, 24, 0), { wp: { page: 1, pageSize: 24 }, atd: null });
  assert.deepStrictEqual(A.plan(1, 24, 30), { wp: { page: 1, pageSize: 12 }, atd: { from: 0, to: 12 } });   // 30 ATD wheels = 3 half pages, rounded up to 4 mixed pages
  assert.deepStrictEqual(A.plan(4, 24, 30), { wp: { page: 4, pageSize: 12 }, atd: { from: 36, to: 48 } });
  assert.deepStrictEqual(A.plan(5, 24, 30), { wp: { page: 3, pageSize: 24 }, atd: null });                   // 4 half pages = Wheel Pros pages 1-2 at full size
  assert.deepStrictEqual(A.plan(2, 3, 30), { wp: { page: 2, pageSize: 3 }, atd: null });                     // odd page size: Wheel Pros only
  // every Wheel Pros item is served exactly once across the mixed and the full pages
  const seen = []; for (let pg = 1; pg <= 6; pg++) { const pl = A.plan(pg, 24, 30).wp; for (let i = (pl.page - 1) * pl.pageSize; i < pl.page * pl.pageSize; i++) seen.push(i); }
  assert.deepStrictEqual(seen, Array.from({ length: seen.length }, (_, i) => i));
});
test('atd: filter, sort, item shape, facets, no cost', async () => {
  const F = async f => A.filter(await A.live(), f);
  A._setData({ items: [
    { sku: 'A100001', brand: 'TIS', model: '544', d: 20, w: 9, bolts: ['6X139.7', '6X135'], off: 18, finish: 'Gloss Black', imgs: ['https://images.atdonline.com/a.jpg'], price: 398, st: 'ship', mpn: '544B-2098', lugs: 6, hub: 106.1, load: 2500, mat: 'alloy' },
    { sku: 'A100002', brand: 'DTS', model: '606', d: 17, w: 8.5, bolts: ['5X127'], off: 0, finish: 'Satin Black', imgs: [], price: 289, st: 'few', mpn: 'x', lugs: 5, hub: 71.5, load: 1900, mat: 'alloy' },
  ] });
  assert.deepStrictEqual((await F({ diameter: '20', boltPattern: '6x139.7' })).map(r => r.sku), ['A100001']);
  assert.deepStrictEqual((await F({ brand: 'dts,Fuel' })).map(r => r.sku), ['A100002']);
  assert.deepStrictEqual((await F({ finish: 'GLOSS BLACK', width: '9.00' })).map(r => r.sku), ['A100001']);
  assert.deepStrictEqual(A.sort(await F({}), 'price', 'asc').map(r => r.sku), ['A100002', 'A100001']);
  const it = A.toItem(await A.bySku('A100001'), true);
  assert.strictEqual(it.price.display, 398); assert.strictEqual(it.price.label, 'each, installation included with a set of 4');
  assert.deepStrictEqual(it.stock, { status: 'call', qty: null, label: 'Ships in 3-5 days' }); // no online card payment for a rim
  assert.strictEqual(A.toItem(await A.bySku('A100002')).stock.label, 'Call to confirm stock'); // fewer than 4
  assert.strictEqual(it.image, 'https://images.atdonline.com/a.jpg'); assert.strictEqual(it.size.boltPattern, '6X139.7/6X135');
  assertNoCost(JSON.stringify(it));
  const f = A.mergeFacets({ brand: [{ value: 'Fuel', count: 5 }], diameter: [{ value: '20.0', count: 3 }], width: [], finish: [], boltPattern: [] }, await F({}));
  assert.deepStrictEqual(f.diameter.find(b => b.value === '20.0'), { value: '20.0', count: 4 }); assert.ok(f.brand.find(b => b.value === 'TIS'));
  assert.ok(A.isSku('A100001')); assert.ok(!A.isSku('AB040BX20904635')); assert.ok(!A.isSku('D53120909850'));
  A._setData({ items: [] });
});

test('computePrice: tire = cost + flat (MAP floor, no match-down); wheel = list', () => {
  const P = (map, msrp, nip) => ({ ...(map != null ? { map: [{ currencyAmount: map, currencyCode: 'USD' }] } : {}), ...(msrp != null ? { msrp: [{ currencyAmount: msrp, currencyCode: 'USD' }] } : {}), ...(nip != null ? { nip: [{ currencyAmount: nip, currencyCode: 'USD' }] } : {}) });
  assert.strictEqual(C.computePrice(P(235, 239, 180), 30, true, { tire: true, rim: 18 }).display, 235);   // cost+35 = 215, MAP 235 wins
  assert.strictEqual(C.computePrice(P(200, 239, 180), 30, true, { tire: true, rim: 18 }).display, 215);   // cost+35 over MAP
  assert.strictEqual(C.computePrice(P(235, 239, 180), 30, true).display, 239);                            // wheel: list, never under MAP
  assert.strictEqual(C.computePrice(P(null, 200, 150), 30, true, { tire: true, rim: 22, lowest: 155 }).display, 195); // +45, no match-down
  assert.strictEqual(C.computePrice(P(null, 200, null), 30, true, { tire: true, lowest: 150 }).display, 200); // no MAP, no cost: list
  // Wheel Pros tires (owner Dec 10 2026): cost + $35 (20" and under) / + $45 (21"+ or unknown)
  assert.strictEqual(C.computePrice(P(null, 398, 100), 30, true, { tire: true, rim: 17 }).display, 135);
  assert.strictEqual(C.computePrice(P(null, 398, 100), 30, true, { tire: true, rim: 20 }).display, 135);
  assert.strictEqual(C.computePrice(P(null, 398, 100), 30, true, { tire: true, rim: 22 }).display, 145);
  assert.strictEqual(C.computePrice(P(null, 398, 100), 30, true, { tire: true }).display, 145);
});

// ---------- By vehicle: our own lists while Wheel Pros keeps /vehicles/v1 closed, and tire sizes for a vehicle ----------
const V = require('../../lib/wheelpros/vehicles');
const rawTire = (sku, title) => ({ sku, skuType: 'TIRE', title, brand: { code: 'NT', description: 'Nitto' }, inventory: { type: 'ST', localStock: 4, globalStock: 9 },
  properties: { dealerCost: String(NIP), nipPrice: String(NIP) }, prices: P('250', String(NIP), '240'), images: [] });
const CREDS = { WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' };

test('vehicles: makes by year, model names fixed for Wheel Pros, spellings to try', () => {
  assert.ok(V.makes(2020).includes('Ram') && !V.makes(2005).includes('Ram') && !V.makes(2020).includes('Pontiac') && V.makes(2005).includes('Pontiac'));
  assert.deepStrictEqual(V.displayModels('Chevrolet', ['Tahoe', 'Silverado', 'Silverado', '4500HD', 'Bolt Incomplete', 'Prius Prime (PHEV)']),
    ['Prius Prime', 'Silverado 1500', 'Silverado 2500 HD', 'Silverado 3500 HD', 'Tahoe']);
  assert.deepStrictEqual(V.displayModels('Ford', ['F-150', 'F-250', "'34", 'Malibu Sedan']), ['F-150', 'F-250 Super Duty']);
  assert.deepStrictEqual(V.candidates('Ford', 'F-150'), ['F-150']);
  assert.deepStrictEqual(V.candidates('Tesla', 'Model 3'), ['3', 'Model 3']);
  assert.deepStrictEqual(V.candidates('Mazda', 'Mazda3'), ['3', 'Mazda3']);
  assert.strictEqual(V.candidates('Lexus', 'ES')[0], 'ES350');
  assert.strictEqual(V.candidates('Mercedes-Benz', 'C-Class')[0], 'C300');
  assert.deepStrictEqual(V.candidates('Lexus', 'ES350'), ['ES350']); // a Wheel Pros name is left alone
  assert.ok(V.candidates('Mercedes-Benz', 'E-Class').length <= V.MAX_TRIES);
});

test('vehicle: Wheel Pros refuses (403) -> makes from our list, models from NHTSA, no submodels; the refusal is remembered', withEnv(CREDS, async () => {
  H._resetVehicles();
  const calls = [];
  C._setFetch(async (url, opt) => {
    calls.push(url);
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    if (url.includes('/vehicles/v1/')) return jsonResp(403, { message: 'not authorized' });
    if (url.startsWith('https://vpic.nhtsa.dot.gov/')) { assert.ok(!opt.headers.Authorization, 'no token goes to NHTSA');
      return jsonResp(200, { Results: /vehicletype\/truck/.test(url) ? [{ Model_Name: 'Silverado' }, { Model_Name: '4500HD' }] : /vehicletype\/car/.test(url) ? [{ Model_Name: 'Malibu' }] : [{ Model_Name: 'Tahoe' }] }); }
    throw new Error('unexpected ' + url);
  });
  const makes = (await call(H.vehicle, '/x?year=2020&type=tire')).json().makes;
  assert.ok(makes.includes('Chevrolet') && makes.includes('Toyota') && !makes.includes('Pontiac'));
  const r = await call(H.vehicle, '/x?year=2020&make=Chevrolet&type=tire');
  assert.strictEqual(r.statusCode, 200);
  assert.deepStrictEqual(r.json().models, ['Malibu', 'Silverado 1500', 'Silverado 2500 HD', 'Silverado 3500 HD', 'Tahoe']);
  assert.deepStrictEqual((await call(H.vehicle, '/x?year=2020&make=Chevrolet&model=Tahoe&type=tire')).json().submodels, []);
  assert.strictEqual(calls.filter(u => u.includes('/vehicles/v1/')).length, 1, 'Wheel Pros is asked once, then left alone for 10 minutes');
  assert.deepStrictEqual((await call(H.vehicle, '/x?year=2020&make=Nope')).json().models, []);
}));

test('sizes: tire sizes Wheel Pros lists for a vehicle; tries its spellings; flotation sizes left out; no cost', withEnv({ ...CREDS, WHEEL_SIZE_OFF: '1' }, async () => {
  H._resetVehicles();
  const asked = [];
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    const q = new URL(url).searchParams; asked.push(q.get('vehicleModel') + ':' + q.get('page'));
    if (q.get('vehicleModel') !== '3') return jsonResp(400, { message: 'unknown model' });
    if (q.get('page') === '1') return jsonResp(200, { totalCount: 26, results: [rawTire('T1', 'NT555 G2 235/45ZR18 98W'), rawTire('T2', 'NT421Q 235/45R18 98W'), rawTire('T3', 'RIDGE GRAP 35X12.50R20 E'), rawTire('T4', 'NEOGEN 235/40ZR19 96W')] });
    return jsonResp(200, { totalCount: 26, results: [rawTire('T5', 'INVO 255/35ZR20 97W'), rawTire('T1', 'NT555 G2 235/45ZR18 98W')] });
  });
  const r = await call(H.sizes, '/x?year=2020&make=Tesla&model=Model%203');
  assert.strictEqual(r.statusCode, 200); assertNoCost(r.body);
  const j = r.json();
  assert.strictEqual(j.model, '3');
  assert.deepStrictEqual(j.sizes.map(s => s.size + 'x' + s.count), ['235/45R18x2', '235/40R19x1', '255/35R20x1']);
  assert.strictEqual(j.total, 5);
  assert.ok(asked.includes('3:1') && asked.includes('3:2') && asked.includes('Model 3:1'));
  const n = asked.length; await call(H.sizes, '/x?year=2020&make=Tesla&model=Model%203'); assert.strictEqual(asked.length, n, 'remembered');
  assert.strictEqual((await call(H.sizes, '/x?year=2020&make=Tesla')).statusCode, 400);
}));

test('sizes: factory (OE) sizes from Wheel-Size are marked; factory sizes not in stock listed; Wheel-Size down never breaks the list', withEnv(CREDS, async () => {
  H._resetVehicles();
  let wsUp = true, wsCalls = 0;
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    if (url.includes('/functions/v1/wheel-size')) { if (new URL(url).searchParams.get('a') === 'models') return jsonResp(200, { ok: false });   // model list unreadable: asks by name
      wsCalls++; const q = new URL(url).searchParams; assert.strictEqual(q.get('a'), 'fit'); assert.strictEqual(q.get('model'), 'Model 3');
      return wsUp ? jsonResp(200, { ok: true, found: true, oeSizes: ['235/45ZR18', '235/40ZR19', '235/35ZR20'], optionSizes: [], bolt: '5x114.3', staggered: false, trims: [{ secret: 'x' }] }) : jsonResp(502, { ok: false }); }
    const q = new URL(url).searchParams;
    if (q.get('vehicleModel') !== '3') return jsonResp(400, { message: 'unknown model' });
    return jsonResp(200, { totalCount: 2, results: [rawTire('T1', 'NT555 G2 235/45ZR18 98W'), rawTire('T5', 'INVO 255/35ZR20 97W')] });
  });
  const j = (await call(H.sizes, '/x?year=2023&make=Tesla&model=Model%203')).json();
  assert.deepStrictEqual(j.sizes.map(s => s.size + ':' + s.factory), ['235/45R18:true', '255/35R20:false']);
  assert.deepStrictEqual(j.factoryNotInStock, ['235/40R19', '235/35R20']);
  assert.deepStrictEqual({ bolt: j.factory.bolt, source: j.factory.source, trims: j.factory.trims }, { bolt: '5x114.3', source: 'Wheel-Size.com', trims: undefined });
  await call(H.sizes, '/x?year=2023&make=Tesla&model=Model%203'); assert.strictEqual(wsCalls, 1, 'factory answer remembered');
  H._resetVehicles(); wsUp = false;
  const k = (await call(H.sizes, '/x?year=2023&make=Tesla&model=Model%203')).json();
  assert.strictEqual(k.factory, null); assert.deepStrictEqual(k.sizes.map(s => s.size), ['235/45R18', '255/35R20']);
}));

test('sizes: a vehicle Wheel Pros does not know answers an empty list, not an error', withEnv(CREDS, async () => {
  H._resetVehicles();
  C._setFetch(async (url) => (url.endsWith('/auth/v1/authorize') ? jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 }) : jsonResp(400, { message: 'unknown model' })));
  const r = await call(H.sizes, '/x?year=2020&make=Ford&model=Expedition%20MAX');
  assert.strictEqual(r.statusCode, 200);
  assert.deepStrictEqual({ model: r.json().model, sizes: r.json().sizes, total: r.json().total }, { model: null, sizes: [], total: 0 });
}));

test('sizes: Wheel Pros down is an error, not "unknown vehicle"', withEnv(CREDS, async () => {
  H._resetVehicles();
  C._setFetch(async (url) => (url.endsWith('/auth/v1/authorize') ? jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 }) : jsonResp(500, { message: 'boom' })));
  assert.strictEqual((await call(H.sizes, '/x?year=2020&make=Ford&model=F-150')).statusCode, 502);
}));

test('search by vehicle: the picked model goes to Wheel Pros in its own spelling', withEnv(CREDS, async () => {
  H._resetVehicles();
  const models = [];
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    if (url.includes('/pricings/')) return jsonResp(200, []);
    const q = new URL(url).searchParams; models.push(q.get('vehicleModel') + '/' + q.get('pageSize'));
    if (q.get('vehicleModel') === 'ES350') return jsonResp(200, { totalCount: 1, results: [rawTire('T1', 'NT421Q 235/45R18 98W')] });
    if (q.get('vehicleModel') === 'F-150') return jsonResp(200, { totalCount: 1, results: [rawTire('T9', 'RIDGE GRAP 275/60R20 115T')] });
    return jsonResp(400, { message: 'unknown model' });
  });
  const r = await call(H.search, '/x?type=tire&year=2020&make=Lexus&model=ES&pageSize=24');
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.json().items[0].sku, 'T1'); assertNoCost(r.body);
  assert.ok(models.includes('ES350/24'), 'the list itself is asked with ES350: ' + models.join(' '));
  models.length = 0;
  assert.strictEqual((await call(H.search, '/x?type=tire&year=2020&make=Ford&model=F-150&pageSize=24')).json().items[0].sku, 'T9');
  assert.deepStrictEqual(models, ['F-150/24'], 'one spelling = no extra calls');
}));

test('search by vehicle: a trim Wheel Pros does not know is dropped, not refused', withEnv(CREDS, async () => {
  H._resetVehicles();
  const asked = [];
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    if (url.includes('/pricings/')) return jsonResp(200, []);
    const q = new URL(url).searchParams; asked.push(q.get('vehicleModel') + '|' + (q.get('vehicleSubModel') || '-') + '|' + q.get('pageSize'));
    if (q.get('vehicleSubModel') && q.get('vehicleSubModel') !== 'Rubicon') return jsonResp(400, { message: 'unknown submodel' });
    return jsonResp(200, { totalCount: 1, results: [rawTire('T1', 'RIDGE GRAP 285/70R17 116Q')] });
  });
  let r = await call(H.search, '/x?type=tire&vehicleYear=2024&vehicleMake=Jeep&vehicleModel=Gladiator&vehicleSubModel=Not%20sure%20%2F%20any%20trim&pageSize=24');
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.json().items[0].sku, 'T1');
  assert.deepStrictEqual(asked, ['Gladiator|-|24'], 'the generic trim never reaches Wheel Pros');
  asked.length = 0; C._resetMemo(); // count real upstream calls, not memo hits
  r = await call(H.search, '/x?type=tire&vehicleYear=2024&vehicleMake=Jeep&vehicleModel=Gladiator&vehicleSubModel=Sport%20S%204dr&pageSize=24');
  assert.strictEqual(r.statusCode, 200); assert.deepStrictEqual(asked, ['Gladiator|Sport S 4dr|1', 'Gladiator|-|24']);
  asked.length = 0; C._resetMemo(); // count real upstream calls, not memo hits
  r = await call(H.search, '/x?type=tire&vehicleYear=2024&vehicleMake=Jeep&vehicleModel=Gladiator&vehicleSubModel=Rubicon&pageSize=24');
  assert.strictEqual(r.statusCode, 200); assert.deepStrictEqual(asked, ['Gladiator|Rubicon|1', 'Gladiator|Rubicon|24'], 'a trim Wheel Pros knows is kept');
}));

test('search by vehicle: a vehicle Wheel Pros has no fitment for gives all tires, flagged vehicleFit unknown', withEnv(CREDS, async () => {
  H._resetVehicles();
  const asked = [];
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    if (url.includes('/pricings/')) return jsonResp(200, []);
    const q = new URL(url).searchParams; asked.push(q.get('vehicleYear') || '-');
    if (q.get('vehicleYear') === '2025') return jsonResp(400, { message: 'no fitment' });
    return jsonResp(200, { totalCount: 1, results: [rawTire('T1', 'RIDGE GRAP 285/70R17 116Q')] });
  });
  let r = await call(H.search, '/x?type=tire&vehicleYear=2025&vehicleMake=Ford&vehicleModel=F-150&pageSize=24');
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.json().vehicleFit, 'unknown'); assert.deepStrictEqual(r.json().vehicle, { year: 2025, make: 'Ford', model: 'F-150' });
  assert.strictEqual(r.json().items[0].sku, 'T1'); assert.ok(asked.includes('-'), 'the list is asked again without the vehicle');
  r = await call(H.search, '/x?type=tire&vehicleYear=2020&vehicleMake=Ford&vehicleModel=F-150&pageSize=24');
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(r.json().vehicleFit, undefined, 'a vehicle Wheel Pros knows is not flagged');
  C._setFetch(async (url) => { if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 }); return jsonResp(400, { message: 'bad' }); });
  r = await call(H.search, '/x?type=tire&vehicleYear=2025&vehicleMake=Ford&vehicleModel=F-150&pageSize=24');
  assert.strictEqual(r.statusCode, 502, 'if the plain list is refused too, it is still an error');
}));

// ---------- tires for a wheel ("Show matching tires", audit Dec 8 2026) ----------
// Rows shaped like live Wheel Pros tire rows (titles copied from the live answer for rim 17).
const liveTire = (sku, title, stock = 20, prices = P('250', String(NIP), '240')) => ({ sku, skuType: 'TIRE', title, brand: { code: 'XX', description: 'Brand' },
  inventory: { type: 'ST', localStock: 0, globalStock: stock }, properties: { dealerCost: String(NIP) }, prices, images: [] });
const RIM17 = [
  liveTire('MTT90000037613', 'Mickey Thompson Tire 37X13.50-17LT BAJA PRO X 37135017', 6, P('769', String(NIP), null)),
  liveTire('N222-780', 'TER GRAP G3 LT285/75R17  128/S E 33.86', 12, P('331', String(NIP), '341')),
  liveTire('MTT90000029618', 'Mickey Thompson Tire 285/65R17 DEEGAN 38 2856517', 8, P('237', String(NIP), null)),
  liveTire('N261-760', 'MOTIVO 365 215/55R17 94V', 15, P('165', String(NIP), '155')),
  liveTire('X1801007451', 'GLADIATOR X COMP HP AS1 215/45R17 91W', 24, P('76', String(NIP), null)),
  liveTire('TOY196530', 'EXTENSA HPII 225/50R17 98V', 1, P('140', String(NIP), '137.55')),
  liveTire('HK1', 'DYNAPRO HT 235/65R17 104H', 30, P('190', String(NIP), '180')),
  liveTire('SM1', 'ECO 195/60R17 90H', 30, P('90', String(NIP), null)),
  liveTire('R18', 'OTHER 225/45R18 95W', 30, P('150', String(NIP), null)),
];
function rimUpstream(rows, seen) {
  return async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    if (url.includes('/pricings/v1/search')) return jsonResp(200, []);
    if (url.includes('/functions/v1/wheel-size')) { if (new URL(url).searchParams.get('a') === 'models') return jsonResp(200, { ok: false });   // model list unreadable: asks by name
      if (seen) seen.ws++;
      return jsonResp(200, { ok: true, found: true, oeSizes: ['205/65R16', '215/55R17', '235/45R18', '235/40ZR19'], optionSizes: [], bolt: '5x114.3', staggered: false }); }
    const q = new URL(url).searchParams; if (seen) seen.search.push(url);
    assert.ok(url.includes('/products/v1/search/tire')); assert.strictEqual(q.get('wheelDiameter'), '17.0'); assert.strictEqual(q.get('width'), null);
    const page = Number(q.get('page')), per = Number(q.get('pageSize'));
    return jsonResp(200, { totalCount: rows.length, results: rows.slice((page - 1) * per, page * per) });
  };
}
const sizesOf = j => j.items.map(i => i.fit.size || i.name);

test('tires-for-wheel: a 17x7.5 +45 car wheel gets car tires in the rim-width range, never LT or flotation', withEnv({ ...CREDS, WHEELPROS_MARKUP_PCT: '20' }, async () => {
  H._resetVehicles();
  const seen = { search: [], ws: 0 }; C._setFetch(rimUpstream(RIM17, seen));
  const r = await call(H.tiresForWheel, '/x?diameter=17&rimWidth=7.5&boltPattern=5X114.3&offset=45&pageSize=12');
  assert.strictEqual(r.statusCode, 200, r.body); assertNoCost(r.body);
  const j = r.json();
  assert.deepStrictEqual(j.match.widthRange, [205, 265]);
  assert.strictEqual(j.match.fitment, 'car'); assert.strictEqual(j.match.ltAllowed, false); assert.strictEqual(j.match.basis, 'rim-width');
  // in stock first, then closest to the ideal width (235), then price
  assert.deepStrictEqual(sizesOf(j), ['235/65R17', '215/55R17', '215/45R17', '225/50R17']); // 215s tie on width and, since Dec 10 (cost + $35, same fixture cost), on price too: list order
  assert.ok(!/37X13|LT285|285\/65|195\/60|R18/.test(JSON.stringify(j.items.map(i => i.name + i.fit.size))));
  assert.strictEqual(j.total, 4); assert.strictEqual(seen.ws, 0, 'no vehicle -> no Wheel-Size call');
  // the default page is 3 tires; the rim list is remembered (no new Wheel Pros search)
  const n = seen.search.length;
  const d = (await call(H.tiresForWheel, '/x?diameter=17&rimWidth=7.5&boltPattern=5X114.3&offset=45')).json();
  assert.strictEqual(d.items.length, 3); assert.strictEqual(d.pageSize, 3); assert.strictEqual(seen.search.length, n);
}));

test('tires-for-wheel: with a vehicle, its factory size comes first and sizes far from its factory diameter are left out', withEnv(CREDS, async () => {
  H._resetVehicles();
  const seen = { search: [], ws: 0 }; C._setFetch(rimUpstream(RIM17, seen));
  const j = (await call(H.tiresForWheel, '/x?diameter=17&rimWidth=7.5&boltPattern=5X114.3&offset=45&year=2020&make=Toyota&model=Camry&submodel=SE&pageSize=12')).json();
  assert.strictEqual(seen.ws, 1);
  assert.strictEqual(j.match.basis, 'factory'); assert.deepStrictEqual(j.match.factorySizes, ['215/55R17']); assert.deepStrictEqual(j.match.factoryNotInStock, []);
  assert.deepStrictEqual(j.match.vehicle, { year: 2020, make: 'Toyota', model: 'Camry' });
  assert.strictEqual(j.items[0].fit.size, '215/55R17'); assert.strictEqual(j.items[0].fit.factory, true);
  assert.ok(!sizesOf(j).includes('235/65R17'), '29" tire is >3% over the Camry factory 26.3"');
  assert.deepStrictEqual(sizesOf(j), ['215/55R17', '225/50R17']); // 215/45R17 (24.6") is 6% under
}));

test('tires-for-wheel: a truck / off-road wheel may get LT and flotation tires; width range follows the rim', withEnv(CREDS, async () => {
  H._resetVehicles(); C._setFetch(rimUpstream(RIM17));
  const j = (await call(H.tiresForWheel, '/x?diameter=17&rimWidth=9&boltPattern=6X139.7&offset=0&pageSize=12')).json();
  assert.strictEqual(j.match.fitment, 'truck'); assert.strictEqual(j.match.ltAllowed, true); assert.deepStrictEqual(j.match.widthRange, [255, 305]);
  const names = j.items.map(i => i.fit.size || 'flotation:' + i.fit.overallDiameter);
  assert.deepStrictEqual(names.sort(), ['285/65R17', '285/75R17', 'flotation:37']);
  // fitment=car overrides the guess
  const k = (await call(H.tiresForWheel, '/x?diameter=17&rimWidth=9&boltPattern=6X139.7&fitment=car&pageSize=12')).json();
  assert.strictEqual(k.match.fitmentSource, 'param'); assert.deepStrictEqual(k.items.map(i => i.fit.size), []);
  // negative offset alone -> off-road
  assert.strictEqual((await call(H.tiresForWheel, '/x?diameter=17&rimWidth=9&offset=-12')).json().match.fitment, 'offroad');
}));

test('tires-for-wheel: a tire past the first 200 scanned still gets cost + MAP (same price as search and checkout)', withEnv({ ...CREDS, WHEELPROS_MARKUP_PCT: '30' }, async () => {
  H._resetVehicles();
  // 205 filler tires (call stock) scanned first, then one in-stock tire that sorts to the top of page 1. Search rows carry list only.
  const rows = Array.from({ length: 205 }, (_, i) => liveTire('F' + i, 'FILL 235/65R17 104H', 0, { msrp: [{ currencyAmount: 200, currencyCode: 'USD' }] }));
  rows.push(liveTire('LATE1', 'LATE 235/65R17 104H', 40, { msrp: [{ currencyAmount: 283, currencyCode: 'USD' }] }));
  const base = rimUpstream(rows);
  C._setFetch(async (url, opt) => {
    if (url.includes('/pricings/v1/search')) { const skus = JSON.parse(opt.body).filters.sku;
      return jsonResp(200, skus.map(sku => ({ sku, prices: sku === 'LATE1' ? P('283', '269', '304') : P('200', '150', null) }))); }
    return base(url, opt);
  });
  const r = await call(H.tiresForWheel, '/x?diameter=17&rimWidth=7.5&pageSize=3');
  assert.strictEqual(r.statusCode, 200, r.body); assertNoCost(r.body);
  const it = r.json().items[0];
  assert.strictEqual(it.sku, 'LATE1');
  assert.strictEqual(it.price.display, 304); // max(MAP 304, cost 269 + $35), not the $283 list price
}));

test('tires-for-wheel: no rim width -> rim diameter + car rules only; bad params are refused', withEnv(CREDS, async () => {
  H._resetVehicles(); C._setFetch(rimUpstream(RIM17));
  const j = (await call(H.tiresForWheel, '/x?diameter=17&pageSize=12')).json();
  assert.strictEqual(j.match.basis, 'diameter'); assert.strictEqual(j.match.widthRange, null);
  assert.deepStrictEqual(sizesOf(j).sort(), ['195/60R17', '215/45R17', '215/55R17', '225/50R17', '235/65R17']);
  for (const [u, param] of [['/x', 'diameter'], ['/x?diameter=17&make=Toyota&model=Camry', 'year'], ['/x?diameter=17&pageSize=13', 'pageSize'],
    ['/x?diameter=17&type=tire', 'type'], ['/x?diameter=40', 'diameter'], ['/x?diameter=17&fitment=boat', 'fitment'], ['/x?diameter=17&rimWidth=30', 'rimWidth']]) {
    const r = await call(H.tiresForWheel, u); assert.strictEqual(r.statusCode, 400, u); assert.strictEqual(r.json().param, param, u);
  }
}));

test('tires-for-wheel: mock mode works without credentials', withEnv({ WHEELPROS_MOCK: '1' }, async () => {
  C._setFetch(async () => { throw new Error('no network in mock'); });
  const r = await call(H.tiresForWheel, '/x?diameter=17&rimWidth=7.5&boltPattern=5X114.3&offset=45');
  assert.strictEqual(r.statusCode, 200, r.body); assertNoCost(r.body);
  assert.deepStrictEqual(sizesOf(r.json()).sort(), ['215/55R17', '225/50R17']);
}));

test('sizes factoryOnly=1: factory + option sizes from Wheel-Size only, no Wheel Pros call; unknown vehicle is not an error', withEnv(CREDS, async () => {
  H._resetVehicles();
  let found = true, wp = 0;
  C._setFetch(async (url) => {
    if (url.includes('/functions/v1/wheel-size')) return jsonResp(200, found ? { ok: true, found: true, oeSizes: ['235/60R18', 'LT265/70R17', '235/40ZR19'], optionSizes: ['235/65R17', '235/60R18'], bolt: '5x114.3', staggered: false } : { ok: true, found: false });
    wp++; return jsonResp(500, {});
  });
  const j = (await call(H.sizes, '/x?year=2018&make=Honda&model=CR-V&factoryOnly=1')).json();
  assert.strictEqual(wp, 0);
  assert.strictEqual(j.found, true); assert.strictEqual(j.factoryOnly, true);
  assert.deepStrictEqual(j.sizes.map(s => s.size + (s.factory ? ':oe' : ':opt') + (s.lt ? ':lt' : '')), ['235/65R17:opt', '265/70R17:oe:lt', '235/60R18:oe', '235/40R19:oe']);
  H._resetVehicles(); found = false;
  const k = (await call(H.sizes, '/x?year=2018&make=Honda&model=Nope&factoryOnly=1'));
  assert.strictEqual(k.statusCode, 200); assert.deepStrictEqual(k.json(), { vehicle: { year: 2018, make: 'Honda', model: 'Nope' }, factoryOnly: true, found: false, sizes: [], factory: null });
}));

test('sizes factoryOnly=1: Wheel-Size down says busy and is not cached; an unknown vehicle is cached', withEnv(CREDS, async () => {
  H._resetVehicles(); let down = true;
  C._setFetch(async () => (down ? jsonResp(503, {}) : jsonResp(200, { ok: true, found: false })));
  const u = '/x?year=2018&make=Honda&model=Busytest&factoryOnly=1', a = await call(H.sizes, u);
  assert.strictEqual(a.statusCode, 200); assert.strictEqual(a.json().busy, true); assert.strictEqual(a.json().found, false);
  assert.strictEqual(a.headers['cache-control'], 'no-store');
  down = false; const b = await call(H.sizes, u);
  assert.strictEqual(b.json().busy, undefined); assert.match(b.headers['cache-control'], /s-maxage/);
}));

test('sizes factoryOnly=1: fit details (bolts, hubs, rims, tires by axle) for the "Fits your vehicle" box', withEnv(CREDS, async () => {
  H._resetVehicles();
  const sz = (tire, rim, load) => ({ tire, rim, psi: null, load, speed: 'W' });
  C._setFetch(async (url) => (url.includes('/functions/v1/wheel-size') ? jsonResp(200, { ok: true, found: true, oeSizes: ['255/40ZR19', '285/40ZR19'], optionSizes: ['235/50R18'], bolt: '5x114.3', staggered: true, trims: [
    { trim: 'GT', bolt: '5x114.3', hub: '70.5', oe: [{ front: sz('255/40ZR19', '9Jx19 ET45', 96), rear: sz('285/40ZR19', '9.5JJx19 ET52.5', 100) }], options: [] },
    { trim: 'Base', bolt: '5x114.3', hub: '70.5', oe: [], options: [{ front: sz('235/50R18', '8Jx18', 97), rear: null }] }, { trim: 'Odd', bolt: '', hub: '', oe: [{ front: sz('', '', null), rear: null }] }] }) : jsonResp(500, {})));
  const f = (await call(H.sizes, '/x?year=2018&make=Honda&model=CR-V&factoryOnly=1')).json().factory;
  assert.strictEqual(f.minRim, 19); assert.deepStrictEqual(f.bolts, ['5x114.3']); assert.deepStrictEqual(f.hubs, [70.5]);
  assert.deepStrictEqual(f.rims, [{ d: 19, w: 9, et: 45 }, { d: 19, w: 9.5, et: 52.5 }, { d: 18, w: 8, et: null }]);
  assert.deepStrictEqual(f.tires, [{ size: '255/40R19', axles: ['front'], oe: true, load: 96 }, { size: '285/40R19', axles: ['rear'], oe: true, load: 100 }, { size: '235/50R18', axles: ['all'], oe: false, load: 97 }]);
}));

// ---------- Dec 25 2026: ATD wheels from the live list ("use our rim rule pricing") ----------
const rim = (n, o) => ({ sku: 'A' + (500000 + n), brand: 'TIS', model: '5' + n, d: 20, w: 9, off: 0, bolts: ['6X139.7'], finish: 'Gloss Black', price: 300 + n, imgs: ['https://images.atdonline.com/x.jpg'], st: 'ship', ...o });
test('atd wheels: shown with price; ATD_WHEELS=off hides them; unknown number is 404', withEnv(CREDS, async () => {
  A._setData({ items: [rim(1)] });
  try {
    C._setFetch(async (url) => url.endsWith('/auth/v1/authorize') ? jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 }) : jsonResp(200, { results: [], totalCount: 0 }));
    const on = await call(H.product, '/x?sku=A500001'); assert.strictEqual(on.statusCode, 200); assert.strictEqual(on.json().item.price.display, 301); assert.strictEqual(on.json().item.stock.status, 'call');
    assert.strictEqual((await call(H.search, '/x?type=wheel&diameter=20')).json().total, 1);
    assert.strictEqual((await call(H.product, '/x?sku=A999999')).statusCode, 404);
    process.env.ATD_WHEELS = 'off';
    assert.strictEqual((await call(H.product, '/x?sku=A500001')).statusCode, 404);
    assert.strictEqual((await call(H.search, '/x?type=wheel&diameter=20')).json().total, 0);
  } finally { delete process.env.ATD_WHEELS; A._setData({ items: [] }); }
}));
test('atd wheels: the live list is asked once per 10 minutes, a failure never breaks the page, one rim out of stock is still found', async () => {
  let n = 0, down = false; const err = console.error; console.error = () => {};
  try {
    A._setData(null); A._setAsk(async (b) => { n++; if (down) throw new Error('down'); return b.p_sku ? (b.p_sku === 'A600000' ? [rim(0, { sku: 'A600000', st: 'none' })] : []) : [rim(1), rim(2, { model: '51', imgs: [] }), { sku: 'BAD' }]; });
    const [x, y] = await Promise.all([A.live(), A.live()]); assert.strictEqual(n, 1); assert.strictEqual(x.length, 2); assert.strictEqual(y, x);
    assert.deepStrictEqual(x[1].imgs, x[0].imgs); // no photo from ATD: the photo of the same brand and model
    assert.strictEqual((await A.bySku('A600000')).st, 'none'); assert.strictEqual(await A.bySku('A600001'), null);
    down = true; A._setAsk(async () => { throw new Error('down'); }); assert.deepStrictEqual(await A.live(), []);
  } finally { console.error = err; A._setData({ items: [] }); }
});
test('atd wheels: the default order shows a new design each time; a full set before a few; the angled photo leads', () => {
  const l = [rim(1, { model: 'X', set: true }), rim(2, { model: 'X', set: true, d: 22 }), rim(3, { model: 'Y', set: true }), rim(4, { model: 'Z', set: false })];
  assert.deepStrictEqual(A.sort(l).map(r => r.sku), ['A500001', 'A500003', 'A500002', 'A500004']);
  A._setData({ items: [rim(1, { imgs: ['https://images.atdonline.com/a_bottom.jpg', 'https://images.atdonline.com/a_angle.jpg'] })] });
  return A.live().then(x => { assert.ok(x[0].imgs[0].endsWith('_angle.jpg')); A._setData({ items: [] }); });
});
test('atd wheels: finish groups read the way the parent catalog reads them', () => {
  for (const [f, k] of [['Satin Bronze w/ Black Ring', 'bronze'], ['Anthracite w/Black Ring', 'gunmetal'], ['Machined & Black', 'black'], ['Machined and Silver', 'silver'], ['High Polish', 'machined'], ['BLK & Milled w/Clear Coat', 'black'], ['Baron Red', 'other']]) assert.strictEqual(A.family(f), k, f);
});
// a stand-in for the parent site's catalog: filters by brand, sorts by diameter, 24 a page, old ATD rows included
function parent(rows) {
  const real = global.fetch; let calls = 0;
  global.fetch = async (u) => { calls++; const q = new URL(u).searchParams, br = (q.get('brand') || '').split(',').filter(Boolean);
    let r = rows.filter(x => !br.length || br.includes(x.brand)); if (q.get('sort') === 'diameter') r = r.slice().sort((a, b) => a.diameter - b.diameter);
    const cnt = (list, k) => [...list.reduce((m, x) => m.set(x[k], (m.get(x[k]) || 0) + 1), new Map())].map(([value, count]) => ({ value, count }));
    const L = +q.get('limit'), P0 = (+q.get('page') - 1) * L; return jsonResp(200, { items: r.slice(P0, P0 + L), total: r.length, facets: { brands: cnt(rows, 'brand'), diameters: cnt(r, 'diameter'), colors: cnt(r, 'color') } }); };
  return { stop: () => { global.fetch = real; }, calls: () => calls };
}
const wpRow = (i) => ({ sku: 'TDW-W' + i, brand: 'Fuel', model: 'M' + i, diameter: 17 + (i % 4), wheelWidth: 9, boltPatterns: ['6x139.7'], color: 'black', price: 200 });
const walk = async (qs, pages) => { C._resetRateLimit(); const out = []; let total; for (let p = 1; p <= pages; p++) { const r = await call(H.search, `/x?type=wheel&catalog=1&pageSize=24&page=${p}${qs}`); assert.strictEqual(r.statusCode, 200, r.body); const j = r.json(); out.push(...j.items); total = j.total; assert.ok(!r.body.includes('__n')); } return { out, total }; };
test('atd wheels in the catalog list: every wheel once, exact count, old sheet rows never shown', withEnv({ ...CREDS, WHEELPROS_SHOW_PRICES: '' }, async () => {
  const oldOne = A.old()[0]; // a rim of the Nov 9 sheet, the way the parent catalog lists it
  const rows = Array.from({ length: 100 }, (_, i) => wpRow(i)); rows.splice(5, 0, { sku: oldOne.sku, brand: oldOne.brand, model: oldOne.model, diameter: oldOne.d, price: oldOne.price, color: 'machined' });
  A._setData({ items: Array.from({ length: 50 }, (_, i) => rim(i, { d: 17 + (i % 6) })) }); const p = parent(rows);
  try {
    for (const qs of ['', '&sortField=diameter', '&sortField=price&sortOrder=asc', '&sortField=price&sortOrder=desc', '&sortField=brand']) {
      const { out, total } = await walk(qs, 7); assert.strictEqual(total, 150, qs); assert.strictEqual(out.length, 150, qs); assert.strictEqual(new Set(out.map(i => i.sku)).size, 150, qs);
      assert.ok(!out.some(i => i.sku === oldOne.sku));
      if (qs.includes('diameter')) assert.deepStrictEqual(out.map(i => i.size.diameter), out.map(i => i.size.diameter).slice().sort((a, b) => a - b));
      if (qs.includes('price')) { const pr = out.slice(0, 50).map(i => i.price.display); assert.ok(pr.every(x => x > 0)); assert.deepStrictEqual(pr, pr.slice().sort((a, b) => (qs.includes('desc') ? b - a : a - b))); assert.ok(out.slice(50).every(i => i.price.display === null)); }
    }
    const j = (await call(H.search, '/x?type=wheel&catalog=1&pageSize=24')).json();
    assert.strictEqual(j.facets.brand.find(b => b.value === 'TIS').count, 50);
    const only = await walk('&brand=TIS', 3); assert.strictEqual(only.total, 50); assert.strictEqual(only.out.length, 50); assert.ok(only.out.every(i => i.brand === 'TIS' && i.price.display > 0));
  } finally { p.stop(); A._setData({ items: [] }); }
}));
test('atd wheels in a long catalog list: in turns, nothing twice, one or two catalog calls a page', withEnv({ ...CREDS, WHEELPROS_SHOW_PRICES: '' }, async () => {
  A._setData({ items: Array.from({ length: 50 }, (_, i) => rim(i, { brand: 'Zeta', d: 17 + (i % 4) })) }); const p = parent(Array.from({ length: 1000 }, (_, i) => wpRow(i)));
  try {
    for (const qs of ['', '&sortField=diameter', '&sortField=price&sortOrder=asc', '&sortField=brand']) {
      const { out, total } = await walk('&brand=Fuel,Zeta' + qs, 44); assert.strictEqual(total, 1050, qs); assert.strictEqual(out.length, 1050, qs); assert.strictEqual(new Set(out.map(i => i.sku)).size, 1050, qs);
      if (qs.includes('diameter')) assert.deepStrictEqual(out.map(i => i.size.diameter), out.map(i => i.size.diameter).slice().sort((a, b) => a - b));
      if (!qs) assert.strictEqual(out.slice(0, 24).filter(i => /^A5/.test(i.sku)).length, 12);
    }
    assert.ok(p.calls() <= 4 * 44 * 3);
  } finally { p.stop(); A._setData({ items: [] }); }
}));
test('atd wheels: sizes and finishes of one rim come from the live list; accents in a brand name are accepted', withEnv(CREDS, async () => {
  A._setData({ items: [rim(1, { d: 22 }), rim(2, { model: '51' }), rim(3)] });
  try {
    const j = (await call(H.search, '/x?type=wheel&family=A500001')).json(); assert.deepStrictEqual(j.items.map(i => i.sku), ['A500002', 'A500001']);
    assert.deepStrictEqual((await call(H.search, '/x?type=wheel&family=A999999')).json().items, []);
    const p = parent([]); try { assert.strictEqual((await call(H.search, '/x?type=wheel&catalog=1&brand=' + encodeURIComponent('König'))).statusCode, 200); } finally { p.stop(); }
  } finally { A._setData({ items: [] }); }
}));

test('stock wording: 11 or more is in stock, 1 to 10 is low stock, none is call', () => {
  const s = (n) => C.stockOf({ type: 'ST', localStock: 0, globalStock: n }).status;
  assert.strictEqual(s(11), 'in_stock'); assert.strictEqual(s(10), 'low'); assert.strictEqual(s(1), 'low'); assert.strictEqual(s(0), 'call');
});

test('upstream memo: the same call twice reaches Wheel Pros once; callers get their own copy', withEnv(CREDS, async () => {
  let n = 0;
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    n++; return jsonResp(200, { a: 1 });
  });
  const cfg = C.config();
  const [x, y] = await Promise.all([C.upstream(cfg, '/products/v1/details/X1'), C.upstream(cfg, '/products/v1/details/X1')]);
  x.a = 2; const z = await C.upstream(cfg, '/products/v1/details/X1');
  assert.strictEqual(n, 1); assert.strictEqual(y.a, 1); assert.strictEqual(z.a, 1);
  await C.upstream(cfg, '/products/v1/details/X2'); assert.strictEqual(n, 2);
}));

test('upstream memo: a failed call is not kept', withEnv(CREDS, async () => {
  let n = 0;
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    n++; return n === 1 ? jsonResp(503, {}) : jsonResp(200, { ok: 1 });
  });
  const cfg = C.config();
  await assert.rejects(C.upstream(cfg, '/products/v1/details/F1'));
  assert.deepStrictEqual(await C.upstream(cfg, '/products/v1/details/F1'), { ok: 1 }); assert.strictEqual(n, 2);
}));

// ---------- Dec 16 2026: every Wheel Pros item = "Call for price" unless WHEELPROS_SHOW_PRICES=1 ----------
test('call for price (Dec 16 2026): search + product go out with no price by default; ATD skus untouched; switch brings prices back', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  const saved = process.env.WHEELPROS_SHOW_PRICES; delete process.env.WHEELPROS_SHOW_PRICES;
  try {
    C._setFetch(async u => String(u).includes('/auth/') ? jsonResp(200, { accessToken: 't', expiresIn: 3600 })
      : String(u).includes('/details/') ? jsonResp(200, rawWheel('W1', P(300, 200, 250)))
      : jsonResp(200, { results: [rawWheel('W1', P(300, 200, 250)), rawWheel('W2', P(400, 250, 320))], totalCount: 2, aggregates: {} }));
    const s = await call(H.search, '/api/wheelpros/search/?type=wheel');
    assert.strictEqual(s.statusCode, 200, s.body);
    const j = s.json(); assert.ok(j.items.length >= 1);
    for (const i of j.items) { assert.strictEqual(i.price.display, null); assert.strictEqual(i.price.label, 'Call for price'); assert.strictEqual(i.compare, undefined); }
    const p = await call(H.product, '/api/wheelpros/product/?sku=W1');
    assert.strictEqual(p.statusCode, 200, p.body); assert.strictEqual(p.json().item.price.display, null); assert.strictEqual(p.json().item.price.label, 'Call for price');
    assertNoCost(s.body); assertNoCost(p.body);
    const atd = C.hidePrices({ items: [{ sku: 'A123456', price: { display: 99, label: 'each' } }, { sku: 'X1', price: { display: 50, label: 'each' } }] });
    assert.strictEqual(atd.items[0].price.display, 99); assert.strictEqual(atd.items[1].price.display, null);
    process.env.WHEELPROS_SHOW_PRICES = '1'; C._resetMemo && C._resetMemo();
    const back = await call(H.product, '/api/wheelpros/product/?sku=W1');
    assert.strictEqual(back.statusCode, 200, back.body); assert.ok(typeof back.json().item.price.display === 'number', back.body);
  } finally { if (saved === undefined) delete process.env.WHEELPROS_SHOW_PRICES; else process.env.WHEELPROS_SHOW_PRICES = saved; }
}));

test('brands (Dec 19 2026): page 1 then the remaining pages in parallel; same list as one-by-one', withEnv({ WHEELPROS_USERNAME: 'u', WHEELPROS_PASSWORD: 'p' }, async () => {
  const pages = [];
  C._setFetch(async (url) => {
    if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
    const page = Number(new URL(url).searchParams.get('page'));
    pages.push(page);
    const n = page < 3 ? 100 : 50;   // 250 brands over 3 pages
    const results = Array.from({ length: n }, (_, i) => ({ brandCode: `B${page}-${i}`, brand: `Brand ${page}-${String(i).padStart(3, '0')}`, isWheel: true }));
    return jsonResp(200, { results, totalCount: 250 });
  });
  const res = await call(H.brands, '/api/wheelpros/brands/?type=wheel');
  assert.strictEqual(res.statusCode, 200, res.body);
  assert.strictEqual(res.json().brands.length, 250);
  assert.deepStrictEqual([...pages].sort(), [1, 2, 3]);   // never asks for page 4/5
  assert.strictEqual(pages[0], 1);
}));

// Dec 22 2026: some wheels are in Wheel Pros search but its details call says "product not found"; a texted link must still open them
test('product: details 404 falls back to the exact SKU from search; a near match, no match or a failed search stays 404', withEnv(CREDS, async () => {
  let rows = [rawWheel('ABL18-20850015CHX', P(300, 200, 250)), rawWheel('ABL18-20850015CH', P(300, 200, 250))], status = 200, asked = [];
  C._resetMemo();
  C._setFetch(async u => {
    u = String(u);
    if (u.includes('/auth/')) return jsonResp(200, { accessToken: 't', expiresIn: 3600 });
    if (u.includes('/details/')) return jsonResp(404, { message: 'product not found' });
    if (u.includes('/products/v1/search/')) { asked.push(u); return jsonResp(status, u.includes('/search/wheel') ? { results: rows, totalCount: rows.length } : { results: [], totalCount: 0 }); }
    return jsonResp(200, []);
  });
  const r = await call(H.product, '/x?sku=ABL18-20850015CH');
  assert.strictEqual(r.statusCode, 200, r.body); assert.strictEqual(r.json().item.sku, 'ABL18-20850015CH'); assertNoCost(r.body);
  assert.ok(asked.some(u => new URL(u).searchParams.get('filter') === 'ABL18-20850015CH'));
  C._resetMemo(); rows = [rawWheel('ABL18-20850015CHX', P(300, 200, 250))];
  assert.strictEqual((await call(H.product, '/x?sku=ABL18-20850015CH')).statusCode, 404);
  C._resetMemo(); status = 500;
  assert.strictEqual((await call(H.product, '/x?sku=ABL18-20850015CH')).statusCode, 404);
}));

// ---------- /fit/: is this wheel size on Wheel Pros' list for the vehicle ----------
const F = require('../../lib/wheelpros/fit');
// table: trim -> { stock: [sizes], lift: [sizes] }; '*' = one entry for all trims
const fitServer = (table, asked = []) => async (url) => {
  if (url.endsWith('/auth/v1/authorize')) return jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 });
  const q = new URL(url).searchParams, trim = q.get('vehicleSubModel'), lifted = q.get('includeLifted') === 'true'; asked.push(url);
  assert.strictEqual(q.get('availabilityType'), 'ALL');
  const row = trim ? table['*'] || table[trim] : null;
  if (!table || (trim && !row) || (lifted && !row) || !Object.keys(table).length) return jsonResp(400, { errorCode: 'VALIDATION_FAILED' });
  if (!q.get('diameter')) return jsonResp(200, { totalCount: 900, results: [] });
  const z = [q.get('diameter'), q.get('width'), (Number(q.get('minOffset')) + Number(q.get('maxOffset'))) / 2, q.get('boltPattern')].join(' ');
  const rows = row ? [row] : Object.values(table).flatMap(t => [t, { stock: t.lift }]);
  return jsonResp(200, { totalCount: rows.some(t => (t.stock || []).includes(z) || (lifted && (t.lift || []).includes(z))) ? 3 : 0, results: [] });
};
const fitUrl = (o = {}) => '/x?' + new URLSearchParams({ year: '2021', make: 'Jeep', model: 'Wrangler', diameter: '17', width: '9', offset: '-12', boltPattern: '5x127', ...o });
const Z = '17.0 9.00 -12 5X127', ZL = '20.0 10.00 -18 5X127';
test('fit: stock, only with a lift, some versions, not listed; trims found once and remembered', withEnv(CREDS, async () => {
  F._resetFit(); const asked = [];
  C._setFetch(fitServer({ Sport: { stock: [Z], lift: [ZL] }, Rubicon: { stock: [Z, '17.0 8.50 0 5X127'], lift: [ZL] } }, asked));
  const j = (await call(F.fit, fitUrl())).json();
  assert.deepStrictEqual([j.listed, j.trims, j.source], ['stock', ['Sport', 'Rubicon'], 'Wheel Pros']);
  const n = asked.length;
  assert.strictEqual((await call(F.fit, fitUrl({ diameter: '20', width: '10', offset: '-18' }))).json().listed, 'lift');
  assert.strictEqual(asked.length - n, 5, 'trims are not looked up again');
  const s = (await call(F.fit, fitUrl({ width: '8.5', offset: '0' }))).json(); assert.deepStrictEqual([s.listed, s.on], ['some', ['Rubicon']]);
  assert.strictEqual((await call(F.fit, fitUrl({ width: '7', offset: '50' }))).json().listed, 'no');
}));
test('fit: one entry for all trims; one known trim never speaks for all; no known trim -> "any"; unknown vehicle -> null', withEnv(CREDS, async () => {
  const listed = async table => { F._resetFit(); C._setFetch(fitServer(table)); return (await call(F.fit, fitUrl())).json(); };
  assert.strictEqual((await listed({ '*': { stock: [Z] } })).listed, 'stock');
  assert.strictEqual((await listed({ '*': { lift: [Z] } })).listed, 'lift');
  assert.strictEqual((await listed({ Rubicon: { stock: [Z] } })).listed, 'some');
  assert.strictEqual((await listed({ 'Rubicon 392': { stock: [Z] } })).listed, 'any');
  assert.strictEqual((await listed({})).listed, null);
}));
test('fit: Wheel Pros down answers busy and is not cached; params are checked', withEnv(CREDS, async () => {
  F._resetFit(); C._setFetch(async url => (url.endsWith('/authorize') ? jsonResp(200, { accessToken: 'TKN', expiresIn: 3600 }) : jsonResp(503, {})));
  const r = await call(F.fit, fitUrl()); assert.deepStrictEqual([r.statusCode, r.json().busy, r.json().listed], [200, true, null]);
  assert.ok(!/s-maxage/.test(r.headers['cache-control'] || r.headers['Cache-Control'] || ''));
  assert.strictEqual((await call(F.fit, fitUrl({ offset: '' }))).statusCode, 400);
  assert.strictEqual((await call(F.fit, fitUrl({ boltPattern: 'BLANK' }))).statusCode, 400);
}));
