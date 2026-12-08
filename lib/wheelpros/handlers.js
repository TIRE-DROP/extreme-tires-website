// Endpoint handlers for /api/wheelpros/*. Each api/wheelpros/<name>.js file just exports one of these.
'use strict';
const C = require('./core');
const M = require('./mock');
const A = require('./atd');
const V = require('./vehicles');
const { RX } = C;

// Shared request pipeline: CORS -> method -> rate limit -> param whitelist -> mock / configured check -> run.
function endpoint(schema, run, { cache = true } = {}) {
  return async (req, res) => {
    const cfg = C.config();
    C.applyCors(req, res, cfg);
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.setHeader('Cache-Control', 'no-store'); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, OPTIONS'); return C.send(res, 405, { error: 'method_not_allowed' }); }
    const wait = C.rateLimited(req);
    if (wait) { res.setHeader('Retry-After', String(wait)); return C.send(res, 429, { error: 'rate_limited' }); }
    const v = C.validate(req.url, { ...schema, mock: RX.flag });
    if (v.error) return C.send(res, 400, v.error);
    const mock = cfg.mock || C.truthy(v.params.mock);
    if (!mock && !C.isConfigured(cfg) && run.needsConfig !== false) return C.send(res, 503, { error: 'not_configured' });
    try {
      const body = await run(v.params, cfg, mock, Date.now() + C.TIMEOUT_MS);
      if (body && body.__status) { const { __status, ...rest } = body; return C.send(res, __status, rest); }
      if (mock) res.setHeader('X-WheelPros-Mock', '1');
      return C.send(res, 200, body, cache);
    } catch (e) { return C.sendError(res, e); }
  };
}
const bad = (param, error = 'invalid_param') => ({ __status: 400, error, param });

// ---------- /api/wheelpros/vehicle ----------
const vehicle = endpoint({ year: RX.year, make: RX.text, model: RX.text, type: RX.type }, async (p, cfg, mock, deadline) => {
  if (p.model && !p.make) return bad('make', 'missing_param');
  if ((p.make || p.model) && !p.year) return bad('year', 'missing_param');
  const type = p.type || 'wheel';
  if (mock) {
    if (!p.year) return { years: M.years() };
    if (!p.make) return { makes: M.VEHICLES.makes };
    if (!p.model) return { models: M.VEHICLES.models[p.make] || [] };
    return { submodels: M.VEHICLES.submodels };
  }
  const e = encodeURIComponent, base = '/vehicles/v1/years';
  const list = j => (Array.isArray(j) ? j : (j && (j.results || j.data || j.items)) || []).map(x => typeof x === 'object' && x ? (x.name || x.value || x.year) : x).filter(x => x != null && x !== '');
  // Wheel Pros keeps its Vehicle API closed for this account (403 since Dec 3 2026). While it does, the lists come from
  // lib/wheelpros/vehicles.js: a fixed list of makes and the NHTSA models. One refusal is remembered for 10 minutes.
  const closed = err => err && err.code === 'upstream' && (err.status === 403 || err.status === 404);
  const ask = async (path, own) => {
    if (Date.now() - VEH_CLOSED_AT > 600e3) {
      try { return { list: list(await C.upstream(cfg, path, { query: { type } }, deadline)) }; }
      catch (err) { if (!closed(err)) throw err; VEH_CLOSED_AT = Date.now(); }
    }
    return { list: await own(), source: 'own' };
  };
  if (!p.year) { const r = await ask(base, async () => M.years()); return { years: r.list.map(Number).filter(Boolean).sort((a, b) => b - a) }; }
  if (!p.make) { const r = await ask(base + '/' + e(p.year) + '/makes', async () => V.makes(p.year)); return { makes: r.list }; }
  if (!p.model) { const r = await ask(base + '/' + e(p.year) + '/makes/' + e(p.make) + '/models', () => V.models(p.year, p.make, u => C.publicJson(u, deadline))); return { models: r.list }; }
  const r = await ask(base + '/' + e(p.year) + '/makes/' + e(p.make) + '/models/' + e(p.model) + '/submodels', async () => []);
  return { submodels: r.list };
});
let VEH_CLOSED_AT = 0;
const _resetVehicles = () => { VEH_CLOSED_AT = 0; MODEL_MEMO.clear(); SIZE_MEMO.clear(); FACTORY_MEMO.clear(); V._reset(); };

// ---------- vehicle -> the Wheel Pros model name, and the tire sizes for it ----------
// The pick lists use NHTSA names; Wheel Pros wants its own (lib/wheelpros/vehicles.js candidates()). A pick with one spelling
// costs nothing. A pick with several ("ES" -> ES350, ES300h ...) is tried once and remembered.
const MODEL_MEMO = new Map(), SIZE_MEMO = new Map();
const vehQuery = (cfg, year, make, model) => ({ vehicleYear: year, vehicleMake: make, vehicleModel: model, availabilityType: 'AVAILABLE', priceType: 'msrp',
  company: cfg.company, customer: cfg.customer || undefined, currencyCode: 'USD' });
const totalOf = j => Number(j && (j.totalCount ?? j.total)) || ((j && (j.results || j.searchResults || j.items)) || []).length;
async function probe(cfg, type, year, make, names, pageSize, deadline) {
  let refused = 0;
  const got = await Promise.all(names.map(n => C.upstream(cfg, '/products/v1/search/' + type, { query: { ...vehQuery(cfg, year, make, n), page: 1, pageSize } }, deadline)
    .then(j => ({ name: n, j, total: totalOf(j) })).catch(err => { if (err.code === 'upstream' && err.status === 400) return null; refused++; if (refused === names.length) throw err; return null; })));
  return got.filter(Boolean);
}
async function resolveModel(cfg, type, year, make, model, deadline) {
  const names = V.candidates(make, model);
  if (names.length < 2) return names[0] || model;
  const key = [type, year, make, model].join('|').toLowerCase();
  if (MODEL_MEMO.has(key)) return MODEL_MEMO.get(key);
  const got = await probe(cfg, type, year, make, names, 1, deadline);
  const hit = got.find(g => g.total > 0) || got[0];
  const name = hit ? hit.name : model;
  if (hit) { MODEL_MEMO.set(key, name); if (MODEL_MEMO.size > 2000) MODEL_MEMO.delete(MODEL_MEMO.keys().next().value); }
  return name;
}

// ---------- factory (OE) sizes from Wheel-Size.com, through the ops backend's wheel-size function (it holds the API key) ----------
// Never fails the sizes answer: off, slow or unknown vehicle -> null. Remembered 6 h like the Wheel Pros list.
const WHEEL_SIZE_URL = () => (process.env.WHEEL_SIZE_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/wheel-size').replace(/\/+$/, '');
const FACTORY_MEMO = new Map();
async function factoryFit(year, make, model) {
  if (process.env.WHEEL_SIZE_OFF === '1') return null;
  const key = [year, make, model].join('|').toLowerCase(), hit = FACTORY_MEMO.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.body;
  let body = null;
  try {
    const q = new URLSearchParams({ a: 'fit', year: String(year), make, model });
    const r = await C.timedFetch(WHEEL_SIZE_URL() + '?' + q, { headers: { Accept: 'application/json' } }, Date.now() + 5000);
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (j && j.ok && j.found) {
      const tiers = (t) => (Array.isArray(t) ? t : []).filter(x => typeof x === 'string' && x.length < 30).slice(0, 20);
      body = { oeSizes: tiers(j.oeSizes), optionSizes: tiers(j.optionSizes), bolt: String(j.bolt || '').slice(0, 40), staggered: !!j.staggered, source: 'Wheel-Size.com' };
    } else if (!(j && j.ok)) return null;   // a failure is not remembered
  } catch { return null; }
  FACTORY_MEMO.set(key, { at: Date.now(), body }); if (FACTORY_MEMO.size > 1000) FACTORY_MEMO.delete(FACTORY_MEMO.keys().next().value);
  return body;
}
// "LT265/70R17" / "235/40ZR19" -> "265/70R17" / "235/40R19" (the size search key)
const plainSize = (s) => { const m = /^(?:P|LT)?(\d{3})\/(\d{2})Z?R(\d{2})/i.exec(String(s || '').trim()); return m ? m[1] + '/' + m[2] + 'R' + m[3] : null; };

// ---------- /api/wheelpros/sizes ----------
// year + make + model -> the tire sizes of the in-stock tires Wheel Pros lists as fitting that vehicle. That list includes
// larger upgrade sizes, so the page tells the shopper to confirm the size on the sidewall. Flotation sizes (35X12.50R20) are
// left out: the size search works on width / ratio / rim.
const sizes = endpoint({ year: RX.year, make: RX.text, model: RX.text }, async (p, cfg, mock, deadline) => {
  for (const k of ['year', 'make', 'model']) if (!p[k]) return bad(k, 'missing_param');
  const vehicle = { year: Number(p.year), make: p.make, model: p.model };
  if (mock) return { vehicle, model: p.model, sizes: [{ size: '265/70R17', width: 265, aspectRatio: 70, diameter: 17, count: 2, factory: true }, { size: '275/55R20', width: 275, aspectRatio: 55, diameter: 20, count: 1, factory: false }], total: 3,
    factory: { oeSizes: ['265/70R17', '275/65R18'], optionSizes: [], bolt: '6x135', staggered: false, source: 'Wheel-Size.com' }, factoryNotInStock: ['275/65R18'] };
  const key = [p.year, p.make, p.model].join('|').toLowerCase(), hit = SIZE_MEMO.get(key);
  const factoryP = factoryFit(p.year, p.make, p.model);
  const withFactory = async (b) => {
    const f = await factoryP;
    if (!f) return { ...b, sizes: b.sizes.map(s => ({ ...s, factory: false })), factory: null, factoryNotInStock: [] };
    const oe = new Set(f.oeSizes.map(plainSize).filter(Boolean));
    const have = new Set(b.sizes.map(s => s.size));
    return { ...b, sizes: b.sizes.map(s => ({ ...s, factory: oe.has(s.size) })), factory: f, factoryNotInStock: [...oe].filter(s => !have.has(s)) };
  };
  if (hit && Date.now() - hit.at < 6 * 3600e3) return withFactory(hit.body);
  const PER = 24, MAX_PAGES = 12, MAX_MODELS = 3;
  const firsts = (await probe(cfg, 'tire', p.year, p.make, V.candidates(p.make, p.model), PER, deadline)).filter(g => g.total > 0).slice(0, MAX_MODELS);
  const rowsOf = j => (j && (j.results || j.searchResults || j.items)) || [];
  const rest = await Promise.all(firsts.map(g => Promise.all(Array.from({ length: Math.max(0, Math.min(MAX_PAGES, Math.ceil(g.total / PER)) - 1) }, (_, i) =>
    C.upstream(cfg, '/products/v1/search/tire', { query: { ...vehQuery(cfg, p.year, p.make, g.name), page: i + 2, pageSize: PER } }, deadline).catch(err => { if (err.code === 'timeout') throw err; return null; })))));
  const seen = new Set(), by = new Map();
  firsts.forEach((g, i) => { for (const j of [g.j, ...rest[i]]) for (const r of rowsOf(j)) {
    if (!r || !r.sku || seen.has(r.sku)) continue; seen.add(r.sku);
    const s = C.normalizeItem(r, cfg, false).size, w = Number(s.width), a = Number(s.aspectRatio), d = Number(s.diameter);
    if (!(w >= 100 && w <= 400 && a >= 20 && a <= 95 && d >= 12 && d <= 30)) continue;
    const size = w + '/' + a + 'R' + d, e = by.get(size) || { size, width: w, aspectRatio: a, diameter: d, count: 0 };
    e.count++; by.set(size, e);
  } });
  const body = { vehicle, model: firsts.length ? firsts[0].name : null,
    sizes: [...by.values()].sort((x, y) => x.diameter - y.diameter || x.width - y.width || x.aspectRatio - y.aspectRatio), total: seen.size };
  SIZE_MEMO.set(key, { at: Date.now(), body }); if (SIZE_MEMO.size > 1000) SIZE_MEMO.delete(SIZE_MEMO.keys().next().value);
  return withFactory(body);
});

// ---------- /api/wheelpros/search ----------
const SEARCH_SCHEMA = {
  type: RX.type, vehicleYear: RX.year, vehicleMake: RX.text, vehicleModel: RX.text, vehicleSubModel: RX.text,
  year: RX.year, make: RX.text, model: RX.text, submodel: RX.text, // short aliases
  brand: RX.text, boltPattern: /^[0-9]{1,2}[xX][0-9]{2,3}(\.[0-9]{1,2})?(,[0-9]{1,2}[xX][0-9]{2,3}(\.[0-9]{1,2})?){0,11}$/, finish: RX.text,
  diameter: /^[0-9]{1,3}(\.[0-9]{1,2})?(,[0-9]{1,3}(\.[0-9]{1,2})?){0,13}$/, width: /^[0-9]{1,3}(\.[0-9]{1,2})?(,[0-9]{1,3}(\.[0-9]{1,2})?){0,13}$/, // lists: wheels, answered from the catalog
  minOffset: RX.num, maxOffset: RX.num,
  includeStaggered: RX.bool, includeLifted: RX.bool, aspectRatio: RX.num, wheelDiameter: RX.num, q: RX.text,
  minPrice: RX.int, maxPrice: RX.int, // per wheel, whole dollars: the Budget filter (catalog)
  catalog: RX.flag, // 1 = answer a wheel search from the parent site's catalog (several ticks per filter, true counts, budget, diameter sort)
  family: RX.sku,   // a wheel sku: every size and finish of that wheel's design (catalog)
  page: RX.int, pageSize: RX.int, sortField: RX.sortField, sortOrder: RX.sortOrder, availabilityType: RX.avail, realTimeInventory: RX.bool,
};
const WHEEL_ONLY = ['boltPattern', 'finish', 'minOffset', 'maxOffset', 'includeStaggered', 'includeLifted', 'minPrice', 'maxPrice', 'catalog', 'family'];
const TIRE_ONLY = ['aspectRatio', 'wheelDiameter'];

// Batch-fetch prices when the search response came back without them. When a markup is set (WHEELPROS_MARKUP_PCT),
// also fetch dealer cost + MAP for every row so the display price can be max(MAP, cost + markup). Cost stays server-side.
// Other sites' prices for these part numbers (Supabase table market_prices, read through the public function
// web_market_prices; rows older than 14 days are left out there). Sets raw.__cmp. Any failure = no comparison, never an error.
const MARKET_URL = (process.env.MARKET_PRICES_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co').replace(/\/+$/, '');
const MARKET_KEY = process.env.MARKET_PRICES_KEY || 'sb_publishable_FmKqxzm9LfbndajCDVpHNA_NLlXbLiP'; // publishable (browser-safe) key
let MARKET = { at: 0, by: null };
// Only well-known retailers set a matched price (owner's call, Dec 6 2026). MARKET_RETAILERS overrides the list.
const KNOWN_SITES = new Set((process.env.MARKET_RETAILERS || 'Tire Rack,Discount Tire,Walmart,SimpleTire,Costco,Sam\'s Club,Amazon,Pep Boys,Summit Racing').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
async function attachMarket(raws) {
  const rows = (raws || []).filter(r => r && r.sku); if (!rows.length || process.env.MARKET_PRICES === 'off') return;
  try {
    if (!MARKET.by || Date.now() - MARKET.at > 300e3) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 2500);
      try {
        const r = await fetch(MARKET_URL + '/rest/v1/rpc/web_market_prices', { method: 'POST', signal: ctl.signal,
          headers: { apikey: MARKET_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ p_skus: Array.from({ length: 200 }, () => '') }) }); // 200+ entries = every fresh row
        if (!r.ok) return;
        const j = await r.json(); MARKET = { at: Date.now(), by: j && typeof j === 'object' ? j : {} };
      } finally { clearTimeout(t); }
    }
    for (const r of rows) { const c = (Array.isArray(MARKET.by[r.sku]) ? MARKET.by[r.sku] : []).filter(x => x && KNOWN_SITES.has(String(x.retailer || '').toLowerCase())); if (c.length) r.__cmp = c; }
  } catch (e) { /* no comparison shown */ }
}

async function fillPrices(cfg, raws, deadline) {
  await attachMarket(raws);
  const marked = cfg.markupPct != null;
  const need = raws.filter(r => r && r.sku && (!r.prices || !Object.keys(r.prices).length || (marked && C.priceOf(r.prices, 'nip') == null)));
  if (!need.length) return;
  const priceType = marked ? ['msrp', 'map', 'nip'] : ['msrp'];
  const chunks = []; for (let i = 0; i < need.length; i += 50) chunks.push(need.slice(i, i + 50));
  await Promise.all(chunks.map(async part => {
    try {
      const j = await C.upstream(cfg, '/pricings/v1/search', { method: 'POST', body: {
        filters: { sku: part.map(r => r.sku), company: cfg.company, ...(cfg.customer ? { customer: cfg.customer } : {}), currency: 'USD' },
        limit: part.length, priceType } }, deadline);
      const by = new Map((Array.isArray(j) ? j : (j && j.results) || []).map(x => [x.sku, x.prices]));
      for (const r of part) if (by.get(r.sku)) r.prices = { ...(r.prices || {}), ...by.get(r.sku) };
    } catch (e) { if (e.code === 'timeout') throw e; /* keeps the prices it had (MSRP), or "Call for price" */ }
  }));
}

function mockSearch(type, f, page, pageSize, cfg) {
  let rows = (type === 'tire' ? M.TIRES : M.WHEELS).map(r => C.normalizeItem(JSON.parse(JSON.stringify(r)), cfg, false));
  const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  if (f.brand) rows = rows.filter(i => eq(i.brand, f.brand) || (type === 'tire' ? M.TIRES : M.WHEELS).some(r => r.sku === i.sku && eq(r.brand.code, f.brand)));
  if (f.diameter) rows = rows.filter(i => Number(i.size.diameter) === Number(f.diameter));
  if (f.wheelDiameter) rows = rows.filter(i => Number(i.size.diameter) === Number(f.wheelDiameter));
  if (f.width) rows = rows.filter(i => Number(i.size.width) === Number(f.width));
  if (f.boltPattern) rows = rows.filter(i => eq(i.size.boltPattern, f.boltPattern));
  if (f.finish) rows = rows.filter(i => eq(i.finish, f.finish));
  if (f.aspectRatio) rows = rows.filter(i => Number(i.size.aspectRatio) === Number(f.aspectRatio));
  if (f.minOffset) rows = rows.filter(i => i.size.offset != null && i.size.offset >= Number(f.minOffset));
  if (f.maxOffset) rows = rows.filter(i => i.size.offset != null && i.size.offset <= Number(f.maxOffset));
  const facets = C.normalizeFacets(null, rows);
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), facets, total: rows.length, page, pageSize, mock: true };
}

// Wheel Pros matches wheel sizes as text: diameter "20.0", width "9.00". A plain "20" finds nothing.
const dec = (v, places) => (v === undefined || v === null || v === '' || places == null || !isFinite(Number(v))) ? v : Number(v).toFixed(places);

// ---------- catalog browse (tiredroponline.com, the parent site) ----------
// Owner Dec 3 2026: "No price filter and no sort by diameter ... need this". Wheel Pros search has neither, so a wheel search
// with a budget (minPrice / maxPrice, per wheel) or sorted by diameter is answered from the parent site's wheel catalog: the same
// wheels (Wheel Pros + ATD) at the same list prices, with every filter. Stock for one wheel still comes live from /product/.
// It also stands in when a live Wheel Pros search fails (it answers 500 for some filters, e.g. boltPattern=6X139.7 alone).
const TD = 'https://tiredroponline.com';
const FAMILY = ['black', 'machined', 'chrome', 'silver', 'gunmetal', 'bronze', 'white', 'other'];
const BANDS = [['b1', null, 199], ['b2', 200, 299], ['b3', 300, 399], ['b4', 400, 599], ['b5', 600, null]]; // per wheel; the page shows them as a set of 4
async function catalogSearch(f, page, pageSize) {
  const q = new URLSearchParams({ kind: 'wheel', browse: '1', limit: String(pageSize), page: String(page) });
  const set = (k, v) => { if (v !== undefined && v !== null && v !== '') q.set(k, String(v)); };
  const nums = (v, lo, hi, round) => String(v === undefined ? '' : v).split(',').map(Number).filter(n => isFinite(n) && n >= lo && n <= hi).map(n => (round ? Math.round(n) : n)).join(',');
  set('brand', f.brand);
  set('bolt', f.boltPattern && String(f.boltPattern).toLowerCase());
  // brand names differ between the two sources (Wheel Pros "Fuel 1PC", catalog "Fuel"): the page ticks catalog names in catalog mode
  set('dia', nums(f.diameter, 12, 30, true));
  set('width', nums(f.width, 3, 16, false));
  set('finish', String(f.finish || '').split(',').map(x => x.trim().toLowerCase()).filter(x => FAMILY.includes(x)).join(','));
  set('minPrice', f.minPrice); set('maxPrice', f.maxPrice); set('offsetMin', f.minOffset); set('offsetMax', f.maxOffset);
  const desc = String(f.sortOrder || 'asc').toLowerCase() === 'desc';
  q.set('sort', f.sortField === 'diameter' ? 'diameter' : f.sortField === 'price' ? (desc ? 'price-desc' : 'price-asc') : f.sortField === 'brand' ? 'brand' : 'best');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  let j;
  try {
    const r = await fetch(TD + '/api/tires?' + q.toString(), { headers: { accept: 'application/json' }, signal: ctl.signal });
    if (!r.ok) { const e = new Error('upstream'); e.code = 'upstream'; e.status = r.status === 400 ? 502 : r.status; throw e; }
    j = await r.json();
  } catch (e) { if (e.name === 'AbortError') { const x = new Error('timeout'); x.code = 'timeout'; throw x; } throw e; } finally { clearTimeout(t); }
  const img = v => (typeof v === 'string' && /^\/[\w%.()\/-]+$/.test(v) ? TD + v : null);
  const items = (j.items || []).map(t => {
    const atd = /^A\d{4,9}$/.test(String(t.sku)), sku = String(t.sku || '').replace(/^TDW-/, ''), image = img(t.image);
    const more = (t.finishes || []).map(x => img(x.image)).filter(Boolean);
    const price = typeof t.price === 'number' && t.price > 0 ? t.price : null;
    return { sku, type: 'wheel', brand: t.brand || null, name: [t.brand, t.model].filter(Boolean).join(' ') || t.title || sku, image, images: image ? [image, ...more.filter(u => u !== image)].slice(0, 4) : [],
      size: { diameter: t.diameter ?? null, width: t.wheelWidth ?? null, offset: typeof t.offset === 'number' ? t.offset : null, boltPattern: (t.boltPatterns || []).join('/').toUpperCase() || null, aspectRatio: null, section: null },
      finish: t.finish || null, price: { display: price, label: price != null ? 'each' : 'Call for price', map: null, msrp: null },
      stock: { status: 'call', qty: null, label: atd ? 'Call to confirm stock' : 'See details for stock' },
      url: '/wheels-tires/?type=wheel&sku=' + encodeURIComponent(sku) };
  });
  const fc = j.facets || {}, list = (a, fn) => (a || []).filter(x => x && x.value != null).map(x => ({ value: fn ? fn(x.value) : x.value, count: x.count || 0 }));
  const facets = { brand: list(fc.brands), diameter: list(fc.diameters), width: list(fc.widths), boltPattern: list(fc.bolts, v => String(v).toUpperCase()),
    finish: list(fc.colors, v => String(v).charAt(0).toUpperCase() + String(v).slice(1)),
    priceBand: (fc.priceBands || []).map(b => ({ value: b.id, count: b.count || 0 })) };
  return { items, facets, total: Number(j.total) || items.length, page, pageSize, source: 'catalog' };
}

// Every size and finish of one wheel's design, for the picker inside a wheel (the catalog's own grouping).
async function catalogFamily(sku) {
  const ask = async id => { const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try { const r = await fetch(TD + '/api/tires?kind=wheel&sku=' + encodeURIComponent(id), { headers: { accept: 'application/json' }, signal: ctl.signal }); return r.ok ? r.json() : null; } catch (e) { return null; } finally { clearTimeout(t); } };
  const j = (/^A\d{4,9}$/.test(sku) ? await ask(sku) : (await ask('TDW-' + sku)) || (await ask(sku)));
  const it = j && j.item; if (!it) return { items: [], facets: {}, total: 0, page: 1, pageSize: 0, source: 'catalog' };
  const img = v => (typeof v === 'string' && /^\/[\w%.()\/-]+$/.test(v) ? TD + v : null);
  const items = (it.variants || []).slice(0, 400).map(v => {
    const s = String(v.sku || '').replace(/^TDW-/, ''), image = img(v.image), price = typeof v.price === 'number' && v.price > 0 ? v.price : null;
    return { sku: s, type: 'wheel', brand: it.brand || null, name: [it.brand, v.model].filter(Boolean).join(' ') || s, image, images: image ? [image] : [],
      size: { diameter: v.diameter ?? null, width: v.width ?? null, offset: typeof v.offset === 'number' ? v.offset : null, boltPattern: [v.bolt, v.bolt2].filter(Boolean).join('/').toUpperCase() || null, aspectRatio: null, section: null },
      finish: v.finish || null, price: { display: price, label: price != null ? 'each' : 'Call for price', map: null, msrp: null },
      stock: { status: 'call', qty: null, label: /^A\d{4,9}$/.test(s) ? 'Call to confirm stock' : 'See details for stock' }, url: '/wheels-tires/?type=wheel&sku=' + encodeURIComponent(s) };
  });
  return { items, facets: {}, total: items.length, page: 1, pageSize: items.length, source: 'catalog' };
}

// Tire filters as a shopper reads them: "diameter" = rim size (Wheel Pros sends overall tire height there), widths without ".0".
function tireFacets(facets, raw, items) {
  const src = raw && !Array.isArray(raw) && typeof raw === 'object' ? raw : {};
  const rimRaw = src.wheelDiameter || src.rimDiameter || src.wheelDiameters;
  const tidy = list => { const m = new Map(); for (const b of list) { const n = Number(b.value); if (!isFinite(n) || n <= 0) continue; const k = String(Math.round(n * 10) / 10); m.set(k, (m.get(k) || 0) + (b.count || 0)); }
    return [...m].map(([value, count]) => ({ value, count })).sort((x, y) => Number(x.value) - Number(y.value)); };
  let rim = [];
  if (rimRaw) { const arr = Array.isArray(rimRaw) ? rimRaw : Array.isArray(rimRaw.buckets) ? rimRaw.buckets : Object.entries(rimRaw).map(([value, count]) => ({ value, count }));
    rim = tidy(arr.map(b => (b && typeof b === 'object' ? { value: b.value ?? b.key ?? b.name, count: Number(b.count ?? b.doc_count ?? 0) || 0 } : { value: b, count: 0 }))); }
  if (!rim.length) { const m = new Map(); for (const it of items) { const d = it.size && it.size.diameter; if (d) m.set(String(d), (m.get(String(d)) || 0) + 1); } rim = tidy([...m].map(([value, count]) => ({ value, count }))); }
  return { ...facets, diameter: rim, width: tidy(facets.width || []) };
}

let RIMS = { at: 0, list: [] };
async function rimCounts(cfg, path, base, deadline) {
  if (RIMS.list.length && Date.now() - RIMS.at < 3600e3) return RIMS.list;
  const sizes = [14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 26];
  const got = await Promise.all(sizes.map(d => C.upstream(cfg, path, { query: { ...base, wheelDiameter: d.toFixed(1), sortField: undefined, sortOrder: undefined, page: 1, pageSize: 1 } }, deadline)
    .then(j => ({ value: String(d), count: Number(j && (j.totalCount ?? j.total)) || 0 })).catch(() => null)));
  const list = got.filter(x => x && x.count > 0);
  if (list.length >= 4) RIMS = { at: Date.now(), list };
  return list.length >= 4 ? list : [];
}


const searchCore = async (p, cfg, mock, deadline) => {
  if (!p.type) return bad('type', 'missing_param');
  const page = Math.max(1, parseInt(p.page || '1', 10)), pageSize = parseInt(p.pageSize || '12', 10);
  if (!(pageSize >= 1 && pageSize <= 24)) return bad('pageSize');
  if (page > 500) return bad('page');
  const other = p.type === 'wheel' ? TIRE_ONLY : WHEEL_ONLY;
  const wrong = other.find(k => p[k] !== undefined); if (wrong) return bad(wrong, 'param_not_for_type');
  const f = { ...p };
  for (const [s, l] of [['year', 'vehicleYear'], ['make', 'vehicleMake'], ['model', 'vehicleModel'], ['submodel', 'vehicleSubModel']])
    if (f[s] !== undefined) { if (f[l] === undefined) f[l] = f[s]; delete f[s]; }
  if (mock) return mockSearch(p.type, f, page, pageSize, cfg);
  const isTire = p.type === 'tire';
  const noVehicle = !f.vehicleYear && !f.vehicleMake && !f.vehicleModel;
  const many = ['diameter', 'width', 'boltPattern'].some(k => String(f[k] === undefined ? '' : f[k]).includes(','));
  if (isTire && many) return bad('diameter');
  if (!isTire && f.family !== undefined) return catalogFamily(String(f.family));
  if (!isTire && noVehicle && f.q === undefined && (/^(1|true)$/.test(String(f.catalog)) || many || f.minPrice !== undefined || f.maxPrice !== undefined || f.sortField === 'diameter')) return catalogSearch(f, page, pageSize);
  if (many) return bad('diameter');
  // Wheels with no sort picked: most popular first (Wheel Pros rank 1 = most popular). Its own default order leads with
  // special-order styles that have no photo or model name.
  if (!isTire && !f.sortField) { f.sortField = 'popularity'; f.sortOrder = 'asc'; }
  // Tires: Wheel Pros stores width as "285.0" and has no aspect ratio on most live tires, so its own aspectRatio filter
  // drops them. Ask by width + rim only, read the aspect ratio from each title, and filter / sort / page here.
  // Dec 6 2026: Wheel Pros now answers 0 for ANY tire search that carries a rim diameter (265 wide alone: 124 tires;
  // 265 + rim 17: 0). So with a width, the rim is filtered here too, from each title, like the aspect ratio.
  // A trim Wheel Pros does not know is dropped, not refused. The home page box sends "Not sure / any trim" and its own trim
  // names (Dec 7 2026: that answered 502 and the Tires list showed "not reachable").
  if (f.vehicleSubModel && f.vehicleYear && f.vehicleMake && f.vehicleModel) {
    if (/not sure|any trim/i.test(f.vehicleSubModel)) delete f.vehicleSubModel;
    else {
      try { await C.upstream(cfg, '/products/v1/search/' + p.type, { query: { ...vehQuery(cfg, f.vehicleYear, f.vehicleMake, f.vehicleModel), vehicleSubModel: f.vehicleSubModel, page: 1, pageSize: 1 } }, deadline); }
      catch (e) { if (e.code === 'upstream' && e.status === 400) delete f.vehicleSubModel; else throw e; }
    }
  }
  if (f.vehicleYear && f.vehicleMake && f.vehicleModel && !f.vehicleSubModel) f.vehicleModel = await resolveModel(cfg, p.type, f.vehicleYear, f.vehicleMake, f.vehicleModel, deadline);
  const localAspect = isTire && f.width !== undefined && (f.aspectRatio !== undefined || f.diameter !== undefined);
  const base = {
    vehicleYear: f.vehicleYear, vehicleMake: f.vehicleMake, vehicleModel: f.vehicleModel, vehicleSubModel: f.vehicleSubModel,
    // Tires: Wheel Pros "diameter" is the overall tire height (33.00); the rim is "wheelDiameter". The page's diameter = the rim.
    brand: f.brand, diameter: isTire ? undefined : dec(f.diameter, 1), width: dec(f.width, isTire ? 1 : 2), filter: f.q,
    ...(isTire ? { aspectRatio: localAspect ? undefined : f.aspectRatio, wheelDiameter: dec(f.wheelDiameter !== undefined ? f.wheelDiameter : f.diameter, 1) }
      : { boltPattern: f.boltPattern, finish: f.finish, minOffset: f.minOffset, maxOffset: f.maxOffset, includeStaggered: f.includeStaggered, includeLifted: f.includeLifted }),
    sortField: f.sortField, sortOrder: f.sortOrder, availabilityType: String(f.availabilityType || 'AVAILABLE').toUpperCase(),
    realTimeInventory: f.realTimeInventory, facetCount: 10, priceType: 'msrp', company: cfg.company, customer: cfg.customer || undefined, currencyCode: 'USD',
  };
  const rowsOf = j => (j && (j.results || j.searchResults || j.items)) || [];
  const path = '/products/v1/search/' + p.type;
  if (localAspect) {
    const PER = 24, MAX_PAGES = 12; // up to 288 tires for one width (rim and ratio filtered below)
    const first = await C.upstream(cfg, path, { query: { ...base, page: 1, pageSize: PER } }, deadline);
    const pages = Math.min(MAX_PAGES, Math.ceil((Number(first && (first.totalCount ?? first.total)) || 0) / PER));
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      C.upstream(cfg, path, { query: { ...base, page: i + 2, pageSize: PER } }, deadline).catch(e => { if (e.code === 'timeout') throw e; return null; })));
    const seen = new Set(), raws = [];
    for (const j of [first, ...rest]) for (const r of rowsOf(j)) { if (r && r.sku && !seen.has(r.sku)) { seen.add(r.sku); raws.push(r); } }
    const want = f.aspectRatio !== undefined ? Number(f.aspectRatio) : null, rim = f.diameter !== undefined ? Number(f.diameter) : null;
    const keep = raws.filter(r => { const s = C.normalizeItem(r, cfg, false).size;
      return (want == null || Number(s.aspectRatio) === want) && (rim == null || Number(s.diameter) === rim); });
    await fillPrices(cfg, keep, deadline);
    let all = keep.map(r => C.normalizeItem(r, cfg, false));
    if (f.sortField === 'price') { const dir = f.sortOrder === 'desc' ? -1 : 1; all = all.sort((x, y) => ((x.price.display ?? Infinity) - (y.price.display ?? Infinity)) * dir); }
    else if (f.sortField === 'brand') { const dir = f.sortOrder === 'desc' ? -1 : 1; all = all.sort((x, y) => String(x.brand).localeCompare(String(y.brand)) * dir); }
    return { items: all.slice((page - 1) * pageSize, page * pageSize), facets: C.normalizeFacets(null, all), total: all.length, page, pageSize };
  }
  // ATD wheels (lib/wheelpros/atd.js) share the list with the live Wheel Pros wheels: half of each page while they last.
  // Not for a vehicle search (the ATD snapshot has no fitment data).
  const atdRows = !isTire && !f.vehicleYear && !f.vehicleMake && !f.vehicleModel ? A.sort(A.filter(p), p.sortField, p.sortOrder) : [];
  const pl = A.plan(page, pageSize, atdRows.length);
  let j;
  try { j = await C.upstream(cfg, path, { query: { ...base, page: pl.wp.page, pageSize: pl.wp.pageSize } }, deadline); }
  catch (e) { if (!isTire && noVehicle && e.code === 'upstream' && e.status >= 500) return catalogSearch(f, page, pageSize); throw e; } // Wheel Pros refused this search: the catalog has the same wheels
  const raws = rowsOf(j);
  await fillPrices(cfg, raws, deadline);
  let items = raws.map(r => C.normalizeItem(r, cfg, false));
  const wpTotal = Number(j && (j.totalCount ?? j.total)) || items.length;
  let facets = C.normalizeFacets(j && (j.facets || j.aggregations), items);
  if (isTire) facets = tireFacets(facets, j && (j.facets || j.aggregations), items);
  // Wheel Pros sends no rim-size counts. For the plain browse list (no size picked) count each rim once an hour.
  if (isTire && items.length && f.diameter === undefined && f.wheelDiameter === undefined && f.width === undefined && !f.brand && !f.q && noVehicle) {
    const rims = await rimCounts(cfg, path, base, deadline); if (rims.length) facets.diameter = rims;
  }
  if (atdRows.length) {
    facets = A.mergeFacets(facets, atdRows);
    if (pl.atd) {
      const mine = atdRows.slice(pl.atd.from, pl.atd.to).map(r => A.toItem(r, false)), mixed = [];
      for (let i = 0; i < Math.max(items.length, mine.length); i++) { if (items[i]) mixed.push(items[i]); if (mine[i]) mixed.push(mine[i]); }
      items = mixed;
      if (p.sortField === 'price') { const dir = String(p.sortOrder || 'asc').toLowerCase() === 'desc' ? -1 : 1; items.sort((x, y) => ((x.price.display ?? Infinity) - (y.price.display ?? Infinity)) * dir); }
    }
  }
  return { items, facets, total: wpTotal + atdRows.length, page, pageSize };
};
// A vehicle Wheel Pros has no fitment for (it answers 400 for model years from 2024 on) is not an error for a shopper: the search
// runs again without the vehicle (all tires) and the answer says vehicleFit "unknown" so the page can ask for a size.
const VEH_KEYS = ['vehicleYear', 'vehicleMake', 'vehicleModel', 'vehicleSubModel', 'year', 'make', 'model', 'submodel'];
const search = endpoint(SEARCH_SCHEMA, async (p, cfg, mock, deadline) => {
  try { return await searchCore(p, cfg, mock, deadline); }
  catch (e) {
    const y = p.vehicleYear || p.year, mk = p.vehicleMake || p.make, md = p.vehicleModel || p.model;
    if (mock || p.type !== 'tire' || !(y && mk && md) || e.code !== 'upstream' || e.status !== 400) throw e;
    const q = { ...p }; for (const k of VEH_KEYS) delete q[k];
    const r = await searchCore(q, cfg, mock, deadline);
    return r && !r.error && !r.__status ? { ...r, vehicleFit: 'unknown', vehicle: { year: Number(y), make: mk, model: md } } : r;
  }
});

// ---------- /api/wheelpros/product ----------
const product = endpoint({ sku: RX.sku }, async (p, cfg, mock, deadline) => {
  if (!p.sku) return bad('sku', 'missing_param');
  if (mock) {
    const r = M.WHEELS.concat(M.TIRES).find(x => x.sku === p.sku);
    if (!r) return { __status: 404, error: 'not_found' };
    return { item: C.normalizeItem(JSON.parse(JSON.stringify(r)), cfg, true), mock: true };
  }
  if (A.isSku(p.sku)) { const r = A.bySku(p.sku); if (r) return { item: A.toItem(r, true) }; }
  const raw = await C.upstream(cfg, '/products/v1/details/' + encodeURIComponent(p.sku), {}, deadline);
  await fillPrices(cfg, [raw], deadline);
  return { item: C.normalizeItem(raw, cfg, true) };
});

// ---------- /api/wheelpros/brands ----------
const brands = endpoint({ type: RX.type }, async (p, cfg, mock, deadline) => {
  if (!p.type) return bad('type', 'missing_param');
  if (mock) return { type: p.type, brands: M.BRANDS[p.type].map(([code, name]) => ({ code, name, parent: name, logo: null })), mock: true };
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const j = await C.upstream(cfg, '/products/v1/brands', { query: { type: p.type, page, pageSize: 100 } }, deadline);
    const rows = (j && j.results) || [];
    for (const b of rows) {
      if (p.type === 'wheel' && b.isWheel === false) continue;
      if (p.type === 'tire' && b.isTire === false) continue;
      const logo = (b.images || []).map(i => i && i.original).find(Boolean) || null;
      out.push({ code: b.brandCode || null, name: b.brand || null, parent: b.parentBrand || null, logo });
    }
    if (!rows.length || out.length >= Number(j.totalCount || 0) || rows.length < 100) break;
  }
  out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { type: p.type, brands: out };
});

// ---------- /api/wheelpros/health ----------
async function healthRun(p, cfg, mock, deadline) {
  const configured = C.isConfigured(cfg);
  let tokenOk = false;
  if (configured) { try { await C.getToken(cfg, deadline, false); tokenOk = true; } catch { tokenOk = false; } }
  return { configured, tokenOk, mock: cfg.mock, markup: cfg.markupPct != null };
}
healthRun.needsConfig = false;
const health = endpoint({}, healthRun, { cache: false });

module.exports = { vehicle, search, sizes, product, brands, health, endpoint, _resetVehicles };
