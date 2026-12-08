process.env.MARKET_PRICES = 'off'; // no live other-site price lookups in unit tests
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
  assert.strictEqual(j.items[0].price.display, 398); // wheels show the list price
  assert.strictEqual(j.items[1].price.display, 1035); // 900*1.15 > MAP
  assert.strictEqual(j.items[0].stock.status, 'in_stock');
  assert.ok(j.facets.brand.length && j.facets.diameter.length);
  assert.match(res.headers['cache-control'], /s-maxage=300, stale-while-revalidate=3600/);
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
  assert.strictEqual(res.json().item.price.display, 254);
  assert.ok(res.json().item.specs.model);
}));

test('mock mode: search returns sample wheels/tires without cost and without credentials', withEnv({}, async () => {
  C._setFetch(async () => { throw new Error('no network in mock'); });
  for (const t of ['wheel', 'tire']) {
    const res = await call(H.search, '/api/wheelpros/search/?type=' + t + '&mock=1');
    assert.strictEqual(res.statusCode, 200, res.body); assertNoCost(res.body);
    const j = res.json(); assert.ok(j.items.length >= 6 && j.items.length <= 12, t + ' count'); assert.strictEqual(j.items[0].image, null);
    for (const i of j.items) { assert.ok(['in_stock', 'low', 'call'].includes(i.stock.status)); assert.ok(['each', 'Call for price'].includes(i.price.label)); }
  }
  const prod = await call(H.product, '/api/wheelpros/product/?sku=MOCK-W-FU1&mock=1'); assert.strictEqual(prod.statusCode, 200); assertNoCost(prod.body);
}));
test('mock mode via env WHEELPROS_MOCK=1 with markup still hides cost', withEnv({ WHEELPROS_MOCK: '1', WHEELPROS_MARKUP_PCT: '40' }, async () => {
  const res = await call(H.search, '/api/wheelpros/search/?type=wheel&pageSize=24');
  assert.strictEqual(res.statusCode, 200); assert.ok(!/nip|cost/i.test(res.body));
  const kmc = res.json().items.find(i => i.sku === 'MOCK-W-KM1'); assert.strictEqual(kmc.price.display, 224); // 160*1.4, no MAP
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
test('atd: filter, sort, item shape, facets, no cost', () => {
  A._setData({ items: [
    { sku: 'A100001', brand: 'TIS', model: '544', d: 20, w: 9, bolts: ['6X139.7', '6X135'], off: 18, finish: 'Gloss Black', img: '/tire-img/a.jpg', price: 398, set: true, trailer: false, mpn: '544B-2098', lugs: 6, hub: 106.1, load: 2500, mat: 'alloy' },
    { sku: 'A100002', brand: 'DTS', model: '606', d: 17, w: 8.5, bolts: ['5X127'], off: 0, finish: 'Satin Black', img: null, price: 289, set: false, trailer: false, mpn: 'x', lugs: 5, hub: 71.5, load: 1900, mat: 'alloy' },
  ] });
  assert.deepStrictEqual(A.filter({ diameter: '20', boltPattern: '6x139.7' }).map(r => r.sku), ['A100001']);
  assert.deepStrictEqual(A.filter({ brand: 'dts,Fuel' }).map(r => r.sku), ['A100002']);
  assert.deepStrictEqual(A.filter({ finish: 'GLOSS BLACK', width: '9.00' }).map(r => r.sku), ['A100001']);
  assert.deepStrictEqual(A.sort(A.filter({}), 'price', 'asc').map(r => r.sku), ['A100002', 'A100001']);
  const it = A.toItem(A.bySku('A100001'), true);
  assert.strictEqual(it.price.display, 398); assert.strictEqual(it.price.label, 'each'); assert.strictEqual(it.stock.label, 'Call to confirm stock');
  assert.strictEqual(it.image, 'https://tiredroponline.com/tire-img/a.jpg'); assert.strictEqual(it.size.boltPattern, '6X139.7/6X135');
  assertNoCost(JSON.stringify(it));
  const f = A.mergeFacets({ brand: [{ value: 'Fuel', count: 5 }], diameter: [{ value: '20.0', count: 3 }], width: [], finish: [], boltPattern: [] }, A.filter({}));
  assert.deepStrictEqual(f.diameter.find(b => b.value === '20.0'), { value: '20.0', count: 4 }); assert.ok(f.brand.find(b => b.value === 'TIS'));
  assert.ok(A.isSku('A100001')); assert.ok(!A.isSku('AB040BX20904635')); assert.ok(!A.isSku('D53120909850'));
  A._setData({ items: [] });
});

test('computePrice: tire at MAP, other-site match, floors', () => {
  const P = (map, msrp, nip) => ({ ...(map != null ? { map: [{ currencyAmount: map, currencyCode: 'USD' }] } : {}), ...(msrp != null ? { msrp: [{ currencyAmount: msrp, currencyCode: 'USD' }] } : {}), ...(nip != null ? { nip: [{ currencyAmount: nip, currencyCode: 'USD' }] } : {}) });
  assert.strictEqual(C.computePrice(P(235, 239, 180), 30, true, { tire: true }).display, 235);            // tire: MAP, not list
  assert.strictEqual(C.computePrice(P(235, 239, 180), 30, true).display, 239);                            // wheel: list, never under MAP
  assert.strictEqual(C.computePrice(P(235, 239, 180), 30, true, { tire: true, lowest: 220 }).display, 235); // match held up by MAP
  assert.strictEqual(C.computePrice(P(null, 200, 150), 30, true, { tire: true, lowest: 180 }).display, 180); // no MAP: match
  assert.strictEqual(C.computePrice(P(null, 200, 150), 30, true, { tire: true, lowest: 155 }).display, 162); // floor = cost + 8%
  assert.strictEqual(C.computePrice(P(null, 200, null), 30, true, { tire: true, lowest: 150 }).display, 200); // no MAP, no cost: no match
  assert.strictEqual(C.computePrice(P(null, 200, 150), 30, true, { tire: true, lowest: 250 }).display, 200); // other site higher: ours stays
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
    if (url.includes('/functions/v1/wheel-size')) { wsCalls++; const q = new URL(url).searchParams; assert.strictEqual(q.get('a'), 'fit'); assert.strictEqual(q.get('model'), 'Model 3');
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
  asked.length = 0;
  r = await call(H.search, '/x?type=tire&vehicleYear=2024&vehicleMake=Jeep&vehicleModel=Gladiator&vehicleSubModel=Sport%20S%204dr&pageSize=24');
  assert.strictEqual(r.statusCode, 200); assert.deepStrictEqual(asked, ['Gladiator|Sport S 4dr|1', 'Gladiator|-|24']);
  asked.length = 0;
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
