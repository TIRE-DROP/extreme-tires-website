// Endpoint handlers for /api/wheelpros/*. Each api/wheelpros/<name>.js file just exports one of these.
'use strict';
const C = require('./core');
const M = require('./mock');
const A = require('./atd');
// Owner Dec 25 2026 ("use our rim rule pricing"): ATD wheels are back, from ATD's live account (lib/wheelpros/atd.js): price rule, stock wording,
// no online card payment. They were hidden from Dec 10 because the only copy was an old price sheet. ATD_WHEELS=off hides them again.
const atdWheelsOn = () => String(process.env.ATD_WHEELS || '').toLowerCase() !== 'off';
const atdLive = async () => (atdWheelsOn() ? A.live() : []);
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
      if (body && body.busy) return C.send(res, 200, body); // a passing failure must not sit in the CDN cache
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
const _resetVehicles = () => { VEH_CLOSED_AT = 0; MODEL_MEMO.clear(); SIZE_MEMO.clear(); FACTORY_MEMO.clear(); RIM_MEMO.clear(); V._reset(); };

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
// Never fails the sizes answer: off or unknown vehicle -> null, slow or down -> undefined. Remembered 6 h like the Wheel Pros list.
const WHEEL_SIZE_URL = () => (process.env.WHEEL_SIZE_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/wheel-size').replace(/\/+$/, '');
const FACTORY_MEMO = new Map();
// versions = with every version on its own (only the "Fits your vehicle" box needs that much)
async function factoryFit(year, make, model, versions) {
  const body = await factoryAll(year, make, model);
  if (!body || versions) return body;
  const { versions: _, ...rest } = body; return rest;
}
async function factoryAll(year, make, model) {
  if (process.env.WHEEL_SIZE_OFF === '1') return null;
  const key = [year, make, model].join('|').toLowerCase(), hit = FACTORY_MEMO.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.body;
  let body = null;
  try {
    // The Wheel-Size model that covers this pick AND year (vehicles.js wsResolve); a year it has not published uses the one before.
    const until = Date.now() + 5000, get = u => C.timedFetch(u, { headers: { Accept: 'application/json' } }, until).then(x => (x.ok ? x.json() : null)).catch(() => null);
    const n = await V.wsResolve(year, make, model, mk => V.wsModels(WHEEL_SIZE_URL(), mk, get));
    const j = n.listed === false ? { ok: true, found: false } : await get(WHEEL_SIZE_URL() + '?' + new URLSearchParams({ a: 'fit', year: String(n.year), make: n.make, model: n.model }));
    if (j && j.ok && j.found) {
      const tiers = (t) => (Array.isArray(t) ? t : []).filter(x => typeof x === 'string' && x.length < 30).slice(0, 20);
      body = { oeSizes: tiers(j.oeSizes), optionSizes: tiers(j.optionSizes), bolt: String(j.bolt || '').slice(0, 40), staggered: !!j.staggered, source: 'Wheel-Size.com', ...fitDetail(j.trims), versions: fitVersions(j.trims),
        ...(n.year !== Number(year) ? { specYear: n.year } : {}) };
    } else if (!(j && j.ok)) return undefined;   // a failure is not remembered
  } catch { return undefined; }
  FACTORY_MEMO.set(key, { at: Date.now(), body }); if (FACTORY_MEMO.size > 1000) FACTORY_MEMO.delete(FACTORY_MEMO.keys().next().value);
  return body;
}
// What the "Fits your vehicle" box on the product pages checks against (owner Dec 25 2026): every bolt pattern and hub bore the trims use, the
// factory rims (diameter, width, offset) and each tire size with the axle it goes on. Left out when Wheel-Size sent no trims.
function fitDetail(trims) {
  const list = (Array.isArray(trims) ? trims : []).slice(0, 60); if (!list.length) return {};
  const uniq = a => [...new Set(a.filter(Boolean))], rims = new Map(), tires = new Map();
  const add = (s, axle, oe) => {
    const m = /^([\d.]+)J*x([\d.]+)(?:\s+ET(-?[\d.]+))?/i.exec(String((s && s.rim) || '').trim());
    if (m) { const r = { d: +m[2], w: +m[1], et: m[3] == null ? null : +m[3] }; rims.set([r.d, r.w, r.et].join('|'), r); }
    const size = plainSize(s && s.tire); if (!size) return;
    const t = tires.get(size) || { size, axles: [], oe: false, load: null, speeds: [] };
    if (!t.axles.includes(axle)) t.axles.push(axle);
    t.oe = t.oe || oe; if (s.load > 0) t.load = t.load == null ? s.load : Math.max(t.load, s.load); // the version that needs the most
    if (/^\(?[A-Z]\)?$/.test(s.speed || '') && !t.speeds.includes(s.speed)) t.speeds.push(s.speed);
    tires.set(size, t);
  };
  for (const t of list) for (const [pairs, oe] of [[t.oe, true], [t.options, false]]) for (const p of Array.isArray(pairs) ? pairs : []) {
    if (!p || !p.front) continue;
    if (p.rear) { add(p.front, 'front', oe); add(p.rear, 'rear', oe); } else add(p.front, 'all', oe);
  }
  // the smallest factory wheel of the version with the biggest brakes: a wheel under this may not clear on some versions
  const smallest = t => Math.min(...[...(t.oe || []), ...(t.options || [])].flatMap(p => [p && p.front, p && p.rear]).map(s => +((/x([\d.]+)/i.exec(String((s && s.rim) || '')) || [])[1])).filter(d => d > 0));
  const mins = list.map(smallest).filter(Number.isFinite);
  return { minRim: mins.length ? Math.max(...mins) : null, bolts: uniq(list.map(t => String(t.bolt || '').slice(0, 20))).slice(0, 6), hubs: uniq(list.map(t => Number(t.hub) || 0)).slice(0, 6),
    rims: [...rims.values()].slice(0, 60), tires: [...tires.values()].slice(0, 60) };
}
// Every version of the vehicle on its own (owner Dec 25 2026: "wired to the wheels api for all the information"): engine, bolts, hub,
// lug thread, torque, and each factory wheel + tire setup with offset, load, speed and pressure. Same name = same version, merged.
function versionName(t) {
  const trim = String(t.trim || '').trim(), eng = String(t.engine || '').replace(/ ?Petrol/i, '').replace(/^(\d+\.\d)\d+L/, '$1L').replace(/ (\d+ hp)$/, ', $1').trim();
  return (/^\d\.\d|^$/.test(trim) || eng.startsWith(trim) ? eng || trim : [trim, eng].filter(Boolean).join(' · ')).slice(0, 70);
}
function fitVersions(trims) {
  const by = new Map(), txt = (v, n) => String(v || '').slice(0, n);
  for (const t of (Array.isArray(trims) ? trims : []).slice(0, 60)) { const n = t && versionName(t); if (n) by.set(n, [...(by.get(n) || []), t]); }
  const side = s => { if (!s || !s.tire) return null; const m = /^([\d.]+)J*x([\d.]+)(?:\s+ET(-?[\d.]+))?/i.exec(String(s.rim || '').trim());
    return { tire: txt(s.tire, 30), d: m ? +m[2] : null, w: m ? +m[1] : null, et: m && m[3] != null ? +m[3] : null, psi: s.psi > 0 ? s.psi : null, load: s.load > 0 ? s.load : null, speed: txt(s.speed, 4) || null }; };
  return [...by].slice(0, 20).map(([name, list]) => {
    const setups = new Map();
    for (const [k, oe] of [['oe', true], ['options', false]]) for (const t of list) for (const p of Array.isArray(t[k]) ? t[k] : []) {
      const x = { oe, front: side(p && p.front), rear: side(p && p.rear) }, id = JSON.stringify([x.front, x.rear]);
      if (x.front && !setups.has(id)) setups.set(id, x);
    }
    return { name, bolt: txt(list[0].bolt, 20), hub: txt(list[0].hub, 10), lug: txt(list[0].lug, 40), torque: txt(list[0].torque, 40), ...fitDetail(list), setups: [...setups.values()].slice(0, 24) };
  });
}
// "LT265/70R17" / "235/40ZR19" -> "265/70R17" / "235/40R19" (the size search key)
const plainSize = (s) => { const m = /^(?:P|LT)?(\d{3})\/(\d{2})Z?R(\d{2})/i.exec(String(s || '').trim()); return m ? m[1] + '/' + m[2] + 'R' + m[3] : null; };

// ---------- /api/wheelpros/sizes ----------
// year + make + model -> the tire sizes of the in-stock tires Wheel Pros lists as fitting that vehicle. That list includes
// larger upgrade sizes, so the page tells the shopper to confirm the size on the sidewall. Flotation sizes (35X12.50R20) are
// left out: the size search works on width / ratio / rim.
// factoryOnly=1: only the vehicle's factory (OE) and option sizes from Wheel-Size.com, no Wheel Pros calls (fast). Never an
// error: an unknown vehicle or Wheel-Size down answers found:false, sizes [] (owner Dec 8 2026: tire search by vehicle).
// Down or slow also says busy:true and is not cached, so the page can ask again.
const sizeRow = (s, option) => { const m = /^(?:P|LT)?(\d{3})\/(\d{2})Z?R(\d{2})/i.exec(String(s || '').trim());
  return m ? { size: m[1] + '/' + m[2] + 'R' + m[3], width: +m[1], aspectRatio: +m[2], diameter: +m[3], factory: !option, option: !!option, lt: /^LT/i.test(String(s).trim()) } : null; };
function factoryRows(f) {
  const out = new Map();
  for (const [list, option] of [[f.oeSizes, false], [f.optionSizes, true]]) for (const s of list || []) { const r = sizeRow(s, option); if (r && !out.has(r.size)) out.set(r.size, r); }
  return [...out.values()].sort((x, y) => x.diameter - y.diameter || x.width - y.width || x.aspectRatio - y.aspectRatio);
}
const sizes = endpoint({ year: RX.year, make: RX.text, model: RX.text, factoryOnly: RX.flag, versions: RX.flag }, async (p, cfg, mock, deadline) => {
  for (const k of ['year', 'make', 'model']) if (!p[k]) return bad(k, 'missing_param');
  const vehicle = { year: Number(p.year), make: p.make, model: p.model };
  if (C.truthy(p.factoryOnly)) {
    const f = mock ? { oeSizes: ['265/70R17', '275/65R18'], optionSizes: ['285/70R17'], bolt: '6x135', staggered: false, source: 'Wheel-Size.com' } : await factoryFit(p.year, p.make, p.model, C.truthy(p.versions));
    return f ? { vehicle, factoryOnly: true, found: true, sizes: factoryRows(f), factory: f } : { vehicle, factoryOnly: true, found: false, sizes: [], factory: null, ...(f === undefined ? { busy: true } : {}) };
  }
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

// ---------- /api/wheelpros/tires-for-wheel ----------
// "Show matching tires" on a wheel (audit Dec 8 2026: a 17x7.5 +45 car wheel was offered a 37X13.50-17LT mud tire at $769, because
// the page asked for "any 17-inch tire"). Here a tire must fit the wheel: same rim diameter, a section width the rim width is
// approved for, no LT / flotation tire on a car wheel, and with a vehicle, the vehicle's factory sizes first and nothing far from
// its factory overall diameter.
// Approved rim widths (inches) per tire section width (mm): the usual tire-industry rim-width chart (Tire & Rim Association ranges
// as tire sellers publish them). A 7.5" rim -> 205-265 mm.
const RIM_CHART = [[155, 4, 5.5], [165, 4.5, 6], [175, 5, 6.5], [185, 5, 7], [195, 5.5, 7], [205, 5.5, 7.5], [215, 6, 7.5], [225, 6, 8], [235, 6.5, 8.5],
  [245, 7, 8.5], [255, 7.5, 9], [265, 7.5, 9.5], [275, 8, 9.5], [285, 8.5, 10], [295, 8.5, 10.5], [305, 9, 11], [315, 9.5, 11], [325, 10, 11.5],
  [335, 10.5, 12], [345, 11, 12.5], [355, 11.5, 13]];
function widthRange(rimWidth) {
  const w = Number(rimWidth); if (!(w > 0)) return null;
  const ok = RIM_CHART.filter(([, lo, hi]) => w >= lo && w <= hi).map(r => r[0]);
  if (!ok.length) return null;
  const min = Math.min(...ok), max = Math.max(...ok);
  const mid = (min + max) / 2, ideal = ok.reduce((b, x) => (Math.abs(x - mid) < Math.abs(b - mid) ? x : b), ok[0]);
  return { min, max, ideal };
}
const overall = (w, a, d) => Math.round((d + 2 * w * a / 100 / 25.4) * 10) / 10; // inches
const LT_RX = /(^|[^A-Z])LT(\d|\b)/;
const FLOT_RX = /(^|[^0-9.])((?:2[6-9]|[34]\d)(?:\.\d+)?)\s*X\s*\d{1,2}/;
// A truck / off-road wheel: 6- or 8-lug, the common 5-lug truck patterns, or zero / negative offset.
function guessFitment(p, fac) {
  if (p.fitment) return { fitment: p.fitment, source: 'param' };
  if (fac && fac.some(s => s.lt)) return { fitment: 'truck', source: 'vehicle' };
  const m = /^(\d{1,2})X([\d.]+)/.exec(String(p.boltPattern || '').toUpperCase());
  if (m) { const lugs = +m[1], pcd = +m[2]; if (lugs >= 6 || (lugs === 5 && [127, 139.7, 150].includes(pcd))) return { fitment: 'truck', source: 'wheel' }; }
  if (p.offset !== undefined && Number(p.offset) <= 0) return { fitment: 'offroad', source: 'wheel' };
  return { fitment: 'car', source: p.boltPattern || p.offset !== undefined ? 'wheel' : 'default' };
}
// Every in-stock tire Wheel Pros has for one rim size (up to 20 pages of 24), remembered 5 minutes.
const RIM_MEMO = new Map();
async function rimScan(cfg, rim, deadline) {
  const key = String(rim), hit = RIM_MEMO.get(key);
  if (hit && Date.now() - hit.at < 300e3) return hit.rows;
  const PER = 24, MAX_PAGES = 20, path = '/products/v1/search/tire';
  const base = { wheelDiameter: Number(rim).toFixed(1), availabilityType: 'AVAILABLE', priceType: 'msrp', company: cfg.company, customer: cfg.customer || undefined, currencyCode: 'USD' };
  const rowsOf = j => (j && (j.results || j.searchResults || j.items)) || [];
  const first = await C.upstream(cfg, path, { query: { ...base, page: 1, pageSize: PER } }, deadline);
  const pages = Math.min(MAX_PAGES, Math.ceil(totalOf(first) / PER));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
    C.upstream(cfg, path, { query: { ...base, page: i + 2, pageSize: PER } }, deadline).catch(e => { if (e.code === 'timeout') throw e; return null; })));
  const seen = new Set(), rows = [];
  for (const j of [first, ...rest]) for (const r of rowsOf(j)) if (r && r.sku && !seen.has(r.sku)) { seen.add(r.sku); rows.push(r); }
  RIM_MEMO.set(key, { at: Date.now(), rows }); if (RIM_MEMO.size > 30) RIM_MEMO.delete(RIM_MEMO.keys().next().value);
  return rows;
}
const STOCK_RANK = { in_stock: 0, low: 1, call: 2 };
const tiresForWheel = endpoint({ diameter: /^[0-9]{2}(\.[05])?$/, rimWidth: /^[0-9]{1,2}(\.[0-9]{1,2})?$/, boltPattern: /^[0-9]{1,2}[xX][0-9.\/xX]{2,24}$/,
  offset: RX.num, fitment: /^(car|truck|offroad)$/, year: RX.year, make: RX.text, model: RX.text, submodel: RX.text, page: RX.int, pageSize: RX.int }, async (p, cfg, mock, deadline) => {
  if (!p.diameter) return bad('diameter', 'missing_param');
  const rim = Number(p.diameter); if (!(rim >= 12 && rim <= 30)) return bad('diameter');
  const rimWidth = p.rimWidth !== undefined ? Number(p.rimWidth) : null; if (rimWidth != null && !(rimWidth >= 3 && rimWidth <= 16)) return bad('rimWidth');
  const page = Math.max(1, parseInt(p.page || '1', 10)), pageSize = parseInt(p.pageSize || '3', 10);
  if (!(pageSize >= 1 && pageSize <= 12)) return bad('pageSize'); if (page > 50) return bad('page');
  const hasVeh = !!(p.year && p.make && p.model);
  if ((p.make || p.model) && !hasVeh) return bad(!p.year ? 'year' : !p.make ? 'make' : 'model', 'missing_param');
  const vehicle = hasVeh ? { year: Number(p.year), make: p.make, model: p.model } : null;
  const fac = hasVeh ? await (mock ? Promise.resolve({ oeSizes: ['215/55R17', '235/45R18'], optionSizes: [], bolt: '5x114.3', staggered: false, source: 'Wheel-Size.com' }) : factoryFit(p.year, p.make, p.model)) : null;
  const facRows = fac ? factoryRows(fac) : [];
  const fit = guessFitment(p, facRows);
  const car = fit.fitment === 'car', range = widthRange(rimWidth);
  const facHere = facRows.filter(s => s.diameter === rim && (!range || (s.width >= range.min && s.width <= range.max)));
  const facOD = facRows.map(s => overall(s.width, s.aspectRatio, s.diameter));
  const [lo, hi] = car ? [0.97, 1.03] : [0.97, 1.08]; // with a vehicle: overall diameter within -3% / +3% (car) or +8% (truck: leveling kits) of a factory size
  const raws = mock ? M.TIRES.map(r => JSON.parse(JSON.stringify(r))) : await rimScan(cfg, rim, deadline);
  const keep = [];
  for (const r of raws) {
    const it = C.normalizeItem(r, cfg, false), s = it.size || {};
    const text = [r.title, r.properties && r.properties.tireSize, r.properties && r.properties.sizeDesc, it.name].filter(Boolean).join(' ').toUpperCase();
    const flot = FLOT_RX.exec(text), lt = LT_RX.test(text);
    const flotRim = flot && /X\s*(?:\d{1,2}\.\d{1,2}|\d{3,4}|\d{1,2})\s*-?\s*Z?R?\s*(\d{2})(?![0-9])/.exec(text.slice(flot.index)); // "37X13.50-17LT" -> 17
    if ((Number(s.diameter) || (flotRim && Number(flotRim[1]))) !== rim) continue;
    if ((flot || lt) && car) continue;
    let size, od, w = Number(s.width), a = Number(s.aspectRatio);
    if (flot) { od = Number(flot[2]); size = null; if (rimWidth != null && rimWidth < 7) continue; }
    else {
      if (!(w >= 100 && w <= 400 && a >= 20 && a <= 95)) continue; // size not readable: never guess a fit
      if (range && (w < range.min || w > range.max)) continue;
      size = w + '/' + a + 'R' + rim; od = overall(w, a, rim);
    }
    if (car && od > 31) continue;
    const isFac = !!size && facHere.some(f => f.size === size && !f.option), isOpt = !!size && !isFac && facHere.some(f => f.size === size);
    if (facOD.length && !isFac && !isOpt && !facOD.some(f => od >= f * lo && od <= f * hi)) continue;
    keep.push({ r, size, od, isFac, isOpt, w });
  }
  await fillPrices(cfg, keep.slice(0, 200).map(k => k.r), deadline);
  const ideal = range ? range.ideal : null;
  const rows = keep.map(k => { const it = C.normalizeItem(k.r, cfg, false); return { it, k,
    key: [k.isFac ? 0 : k.isOpt ? 1 : 2, STOCK_RANK[it.stock.status] ?? 3, ideal && k.size ? Math.round(Math.abs(k.w - ideal) / 10) : 0, it.price.display ?? 1e9] }; })
    .sort((x, y) => { for (let i = 0; i < 4; i++) if (x.key[i] !== y.key[i]) return x.key[i] - y.key[i]; return String(x.it.sku).localeCompare(String(y.it.sku)); });
  // Prices (cost + MAP) were only fetched for the first 200 scanned tires. A tire past that can still sort onto this page; without
  // its cost and MAP it fell back to list price (e.g. Nitto N224-100: $283 here vs $304 on search, product and checkout, and under MAP).
  // Fetch prices for the page rows that lack them and re-price them, so every tire shown matches the price checkout charges.
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const unpriced = pageRows.filter(({ k }) => !keep.slice(0, 200).includes(k)).map(({ k }) => k.r);
  if (unpriced.length) { await fillPrices(cfg, unpriced, deadline); for (const row of pageRows) if (unpriced.includes(row.k.r)) row.it = C.normalizeItem(row.k.r, cfg, false); }
  const items = pageRows.map(({ it, k }) => ({ ...it, fit: { size: k.size, factory: k.isFac, option: k.isOpt, overallDiameter: k.od } }));
  const have = new Set(keep.map(k => k.size));
  return { items, total: rows.length, page, pageSize,
    match: { diameter: rim, rimWidth, widthRange: range ? [range.min, range.max] : null, idealWidth: ideal, fitment: fit.fitment, fitmentSource: fit.source,
      ltAllowed: !car, maxOverallDiameter: car ? 31 : null, vehicle, vehicleFound: hasVeh ? !!fac : null,
      factorySizes: facHere.map(f => f.size), factoryNotInStock: facHere.filter(f => !have.has(f.size)).map(f => f.size),
      basis: facHere.length ? 'factory' : range ? 'rim-width' : 'diameter' },
    ...(mock ? { mock: true } : {}) };
});

// ---------- /api/wheelpros/search ----------
const SEARCH_SCHEMA = {
  type: RX.type, vehicleYear: RX.year, vehicleMake: RX.text, vehicleModel: RX.text, vehicleSubModel: RX.text,
  year: RX.year, make: RX.text, model: RX.text, submodel: RX.text, // short aliases
  brand: RX.brand, boltPattern: /^[0-9]{1,2}[xX][0-9]{2,3}(\.[0-9]{1,2})?(,[0-9]{1,2}[xX][0-9]{2,3}(\.[0-9]{1,2})?){0,11}$/, finish: RX.text,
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
  const marked = cfg.markupPct != null || C.wheelRuleOn(); // the wheel size rule (Dec 14 2026) needs dealer cost too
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
// wheels at the same list prices, with every filter. Stock for one wheel still comes live from /product/.
// It also stands in when a live Wheel Pros search fails (it answers 500 for some filters, e.g. boltPattern=6X139.7 alone).
const TD = 'https://tiredroponline.com';
const FAMILY = ['black', 'machined', 'chrome', 'silver', 'gunmetal', 'bronze', 'white', 'other'];
async function catalogPage(f, page, pageSize) {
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
  const items = (j.items || []).map((t, n) => ({ ...t, n })).filter(t => !A.isSku(t.sku)).map(t => { // its ATD rows are the old Nov 9 price sheet: never shown
    const sku = String(t.sku || '').replace(/^TDW-/, ''), image = img(t.image);
    const more = (t.finishes || []).map(x => img(x.image)).filter(Boolean);
    const price = typeof t.price === 'number' && t.price > 0 ? t.price : null;
    return { __n: t.n, sku, type: 'wheel', brand: t.brand || null, name: [t.brand, t.model].filter(Boolean).join(' ') || t.title || sku, image, images: image ? [image, ...more.filter(u => u !== image)].slice(0, 4) : [],
      size: { diameter: t.diameter ?? null, width: t.wheelWidth ?? null, offset: typeof t.offset === 'number' ? t.offset : null, boltPattern: (t.boltPatterns || []).join('/').toUpperCase() || null, aspectRatio: null, section: null },
      finish: t.finish || null, price: { display: price, label: price != null ? 'each' : 'Call for price', map: null, msrp: null },
      stock: { status: 'call', qty: null, label: 'See details for stock' },
      url: '/wheels-tires/?type=wheel&sku=' + encodeURIComponent(sku) };
  });
  const fc = j.facets || {}, list = (a, fn) => (a || []).filter(x => x && x.value != null).map(x => ({ value: fn ? fn(x.value) : x.value, count: x.count || 0 }));
  const facets = { brand: list(fc.brands, v => (v === 'Maxx1M' ? 'Maxxim' : v)), diameter: list(fc.diameters), width: list(fc.widths), boltPattern: list(fc.bolts, v => String(v).toUpperCase()),
    finish: list(fc.colors, v => String(v).charAt(0).toUpperCase() + String(v).slice(1)),
    priceBand: (fc.priceBands || []).map(b => ({ value: b.id, count: b.count || 0 })) };
  return { items, facets, total: Number(j.total) || items.length };
}
const PER = 24;
// The catalog list with the live ATD wheels in it. The parent site's own ATD rows (the old sheet) are dropped and taken out of the counts.
//   up to 240 catalog wheels: the whole list is read, so every page is full and the count is exact
//   more: one or two catalog pages per answer; a page can be short where old ATD rows were dropped (the finder asks for the next page)
async function catalogSearch(f, page, pageSize) {
  const live = await atdLive(), mine = A.sort(A.filter(live, f), f.sortField, f.sortOrder), gone = A.filter(A.old(), f);
  const at = (page - 1) * pageSize, onlyAtd = f.brand !== undefined && String(f.brand).split(',').every(b => live.some(r => r.brand.toUpperCase() === b.trim().toUpperCase()));
  // a search for ATD brands only does not need the parent site: when it does not answer, the live rims still show
  const first = await catalogPage(f, 1 + Math.floor(at / 2 / PER), PER).catch(e => { if (onlyAtd && mine.length) return { items: [], facets: {}, total: 0 }; throw e; });
  const facets = A.swapFacets(first.facets, f, A.old(), live);
  let cat = first.total, all = null;
  if (cat <= 240) {
    const n = 1 + Math.floor(at / 2 / PER);
    const pages = await Promise.all(Array.from({ length: Math.ceil(cat / PER) }, (_, i) => (i + 1 === n ? first : catalogPage(f, i + 1, PER))));
    all = pages.flatMap(x => x.items); cat = all.length;
  } else if (!first.items.length && cat - gone.length <= Math.max(2, cat * 0.02)) { all = []; cat = 0; } // only ATD brands picked
  // Order: price = priced ATD wheels first (the catalog's wheels say "Call for price"); diameter and brand = block by block; else in turns
  let blocks = null;
  const total = (all ? cat : Math.max(0, cat - gone.length)) + mine.length;
  if (f.sortField === 'diameter' || f.sortField === 'brand') {
    const key = f.sortField, val = r => (key === 'brand' ? r.brand : r.d), cval = i => (key === 'brand' ? i.brand : i.size.diameter);
    const ticked = String(f[key] === undefined ? '' : f[key]).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
    const m = new Map(), id = v => String(key === 'diameter' ? Number(v) : v).toUpperCase(), bump = (v, k, n) => { const b = m.get(id(v)) || { v, a: 0, c: 0 }; b[k] += n; m.set(id(v), b); };
    if (all) for (const i of all) bump(cval(i), 'c', 1);
    else for (const b of first.facets[key] || []) if (b.count && (!ticked.length || ticked.some(t => id(t) === id(b.value)))) bump(b.value, 'c', b.count);
    for (const r of mine) bump(val(r), 'a', 1);
    blocks = [...m.values()].sort((x, y) => (key === 'diameter' ? x.v - y.v : String(x.v).localeCompare(String(y.v))));
    if (all) all = all.slice().sort((x, y) => (key === 'diameter' ? cval(x) - cval(y) : String(cval(x)).localeCompare(String(cval(y)))));
    else if (blocks.reduce((n, b) => n + b.c, 0) !== cat) blocks = null; // the counts do not add up: take turns instead
  }
  const mode = f.sortField === 'price' && !C.showPrices() ? 'first' : 'turns', before = n => A.atdBefore(n, mine.length, cat, mode, blocks);
  const a0 = before(at), a1 = before(at + pageSize), c0 = at - a0, c1 = Math.min(cat, at + pageSize - a1);
  let theirs = [];
  if (all) theirs = all.slice(c0, c1).map((it, i) => ({ it, n: c0 + i }));
  else if (c1 > c0) {
    const from = Math.floor(c0 / PER), to = Math.floor((c1 - 1) / PER), have = Math.floor(at / 2 / PER);
    const got = await Promise.all(Array.from({ length: to - from + 1 }, (_, i) => (from + i === have ? first : catalogPage(f, from + i + 1, PER))));
    got.forEach((g, i) => g.items.forEach(it => { const n = (from + i) * PER + it.__n; if (n >= c0 && n < c1) theirs.push({ it, n }); }));
  }
  const slot = new Map(theirs.map(x => [x.n, x.it])), items = [];
  for (let n = at, a = a0, c = c0; n < at + pageSize; n++) { // walk the places of this page in list order
    if (before(n + 1) > a) { if (mine[a]) items.push(A.toItem(mine[a], false)); a++; } else { const it = slot.get(c); if (it) { const { __n, ...rest } = it; items.push(rest); } c++; }
  }
  if (f.sortField === 'price' && mode === 'turns') { const dir = String(f.sortOrder || 'asc').toLowerCase() === 'desc' ? -1 : 1; items.sort((x, y) => ((x.price.display ?? Infinity) - (y.price.display ?? Infinity)) * dir); }
  return { items, facets, total, page, pageSize, source: 'catalog' };
}

// Every size and finish of one wheel's design, for the picker inside a wheel (the catalog's own grouping).
async function catalogFamily(sku) {
  if (A.isSku(sku)) { // an ATD wheel: the same brand and model, from the live list
    const me = atdWheelsOn() ? await A.bySku(sku) : null, same = me ? (await A.live()).filter(r => r.brand === me.brand && r.model === me.model) : [];
    if (me && !same.some(r => r.sku === sku)) same.push(me);
    const items = A.sort(same, 'diameter').slice(0, 400).map(r => A.toItem(r, false));
    return { items, facets: {}, total: items.length, page: 1, pageSize: items.length, source: 'catalog' };
  }
  const ask = async id => { const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try { const r = await fetch(TD + '/api/tires?kind=wheel&sku=' + encodeURIComponent(id), { headers: { accept: 'application/json' }, signal: ctl.signal }); return r.ok ? r.json() : null; } catch (e) { return null; } finally { clearTimeout(t); } };
  const j = (await ask('TDW-' + sku)) || (await ask(sku));
  const it = j && j.item; if (!it) return { items: [], facets: {}, total: 0, page: 1, pageSize: 0, source: 'catalog' };
  const img = v => (typeof v === 'string' && /^\/[\w%.()\/-]+$/.test(v) ? TD + v : null);
  const items = (it.variants || []).filter(v => !A.isSku(v.sku)).slice(0, 400).map(v => {
    const s = String(v.sku || '').replace(/^TDW-/, ''), image = img(v.image), price = typeof v.price === 'number' && v.price > 0 ? v.price : null;
    return { sku: s, type: 'wheel', brand: it.brand || null, name: [it.brand, v.model].filter(Boolean).join(' ') || s, image, images: image ? [image] : [],
      size: { diameter: v.diameter ?? null, width: v.width ?? null, offset: typeof v.offset === 'number' ? v.offset : null, boltPattern: [v.bolt, v.bolt2].filter(Boolean).join('/').toUpperCase() || null, aspectRatio: null, section: null },
      finish: v.finish || null, price: { display: price, label: price != null ? 'each' : 'Call for price', map: null, msrp: null },
      stock: { status: 'call', qty: null, label: 'See details for stock' }, url: '/wheels-tires/?type=wheel&sku=' + encodeURIComponent(s) };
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
  // Not for a vehicle search (ATD sends no fitment data).
  const atdRows = !isTire && !f.vehicleYear && !f.vehicleMake && !f.vehicleModel ? A.sort(A.filter(await atdLive(), p), p.sortField, p.sortOrder) : [];
  const pl = A.plan(page, pageSize, atdRows.length);
  let j;
  try { j = await C.upstream(cfg, path, { query: { ...base, page: pl.wp.page, pageSize: pl.wp.pageSize } }, deadline); }
  catch (e) { if (!isTire && noVehicle && e.code === 'upstream' && e.status >= 500) return catalogSearch(f, page, pageSize); throw e; } // Wheel Pros refused this search: the catalog has the same wheels
  const raws = rowsOf(j);
  // Wheel Pros sends no rim-size counts. For the plain browse list (no size picked) count each rim once an hour.
  // Started before the price lookup so both run at the same time (rimCounts never rejects: each call has its own catch).
  const rimsP = isTire && raws.length && f.diameter === undefined && f.wheelDiameter === undefined && f.width === undefined && !f.brand && !f.q && noVehicle
    ? rimCounts(cfg, path, base, deadline) : null;
  await fillPrices(cfg, raws, deadline);
  let items = raws.map(r => C.normalizeItem(r, cfg, false));
  const wpTotal = Number(j && (j.totalCount ?? j.total)) || items.length;
  let facets = C.normalizeFacets(j && (j.facets || j.aggregations), items);
  if (isTire) facets = tireFacets(facets, j && (j.facets || j.aggregations), items);
  if (rimsP) { const rims = await rimsP; if (rims.length) facets.diameter = rims; }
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
// Dec 22 2026: Wheel Pros answers "product not found" on its details call for some wheels its own search lists (ABL18-20850015CH), so a link
// texted to a customer opened "This item is not available". The search row has the same fields: use it when the SKU is exactly the same.
// Finds nothing or fails: null, and the page says not available as before.
async function findBySku(cfg, sku, deadline) {
  const query = { filter: sku, page: 1, pageSize: 24, availabilityType: 'AVAILABLE', priceType: 'msrp', company: cfg.company, customer: cfg.customer || undefined, currencyCode: 'USD' };
  const want = String(sku).toUpperCase();
  const found = await Promise.all(['wheel', 'tire'].map(type => C.upstream(cfg, '/products/v1/search/' + type, { query }, deadline)
    .then(j => ((j && (j.results || j.searchResults || j.items)) || []).find(r => r && String(r.sku).toUpperCase() === want) || null, () => null)));
  return found[0] || found[1];
}
const product = endpoint({ sku: RX.sku }, async (p, cfg, mock, deadline) => {
  if (!p.sku) return bad('sku', 'missing_param');
  if (mock) {
    const r = M.WHEELS.concat(M.TIRES).find(x => x.sku === p.sku);
    if (!r) return { __status: 404, error: 'not_found' };
    return { item: C.normalizeItem(JSON.parse(JSON.stringify(r)), cfg, true), mock: true };
  }
  if (A.isSku(p.sku)) { const r = atdWheelsOn() ? await A.bySku(p.sku) : null; return r ? { item: A.toItem(r, true) } : { __status: 404, error: 'not_found' }; }
  let raw;
  try { raw = await C.upstream(cfg, '/products/v1/details/' + encodeURIComponent(p.sku), {}, deadline); }
  catch (e) {
    if (e.code !== 'upstream' || e.status !== 404) throw e;
    raw = await findBySku(cfg, p.sku, deadline);
    if (!raw) throw e;
  }
  await fillPrices(cfg, [raw], deadline);
  return { item: C.normalizeItem(raw, cfg, true) };
});

// ---------- /api/wheelpros/brands ----------
const brands = endpoint({ type: RX.type }, async (p, cfg, mock, deadline) => {
  if (!p.type) return bad('type', 'missing_param');
  if (mock) return { type: p.type, brands: M.BRANDS[p.type].map(([code, name]) => ({ code, name, parent: name, logo: null })), mock: true };
  const out = [];
  const take = (j) => {
    const rows = (j && j.results) || [];
    for (const b of rows) {
      if (p.type === 'wheel' && b.isWheel === false) continue;
      if (p.type === 'tire' && b.isTire === false) continue;
      const logo = (b.images || []).map(i => i && i.original).find(Boolean) || null;
      out.push({ code: b.brandCode || null, name: b.brand || null, parent: b.parentBrand || null, logo });
    }
    return rows.length;
  };
  const get = (page) => C.upstream(cfg, '/products/v1/brands', { query: { type: p.type, page, pageSize: 100 } }, deadline);
  // Page 1 says how many brands there are; pages 2-5 (if needed) are then fetched at the same time instead of one by one.
  const first = await get(1);
  const firstRows = take(first);
  const total = Number((first && first.totalCount) || 0);
  if (firstRows >= 100 && total > 100) {
    const more = [];
    for (let page = 2; page <= Math.min(5, Math.ceil(total / 100)); page++) more.push(get(page));
    for (const j of await Promise.all(more)) take(j);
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

module.exports = { vehicle, search, sizes, tiresForWheel, product, brands, health, endpoint, _resetVehicles };
