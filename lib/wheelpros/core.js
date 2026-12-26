// Wheel Pros API proxy core: config, CORS, param validation, rate limit, token cache, upstream fetch, normalizers.
// SECURITY: dealer cost (NIP) is used ONLY to compute a display price server-side and is never returned.
// Credentials come from env vars only (never logged, never echoed).
'use strict';

const BASE = 'https://api.wheelpros.com';
const TIMEOUT_MS = 9000;
// Speed (Dec 14 2026): the CDN keeps an answer fresh 10 min, then serves it instantly for up to a day while it refreshes in the
// background (stale-while-revalidate), so shoppers almost never wait on Wheel Pros. A cron (api/wheelpros/warm.js) keeps the
// first wheel and tire pages warm.
const CACHE_OK = 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400';

// ---------- config ----------
function config(env = process.env) {
  const markupRaw = env.WHEELPROS_MARKUP_PCT;
  const markup = markupRaw != null && markupRaw !== '' && isFinite(Number(markupRaw)) && Number(markupRaw) >= 0 ? Number(markupRaw) : null;
  return {
    username: env.WHEELPROS_USERNAME || '',
    password: env.WHEELPROS_PASSWORD || '',
    company: env.WHEELPROS_COMPANY || '1000',
    customer: env.WHEELPROS_CUSTOMER || '',
    markupPct: markup,
    extraOrigins: (env.WHEELPROS_ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean),
    mock: env.WHEELPROS_MOCK === '1',
  };
}
const isConfigured = cfg => !!(cfg.username && cfg.password);

// ---------- CORS ----------
const FIXED_ORIGINS = ['https://extremetires.com', 'https://www.extremetires.com', 'https://extrememobiletires.com', 'https://www.extrememobiletires.com', 'https://yte3rp-um.myshopify.com']; // extremetires.com = the live store domain since Nov 2026
const SHOPIFY_PREVIEW = /^https:\/\/([a-z0-9-]+\.)+shopifypreview\.com$/i;
function originAllowed(origin, cfg) {
  if (!origin || typeof origin !== 'string') return false;
  const o = origin.replace(/\/+$/, '');
  return FIXED_ORIGINS.includes(o) || cfg.extraOrigins.includes(o) || SHOPIFY_PREVIEW.test(o);
}
function applyCors(req, res, cfg) {
  const origin = req.headers && req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (originAllowed(origin, cfg)) {
    res.setHeader('Access-Control-Allow-Origin', origin.replace(/\/+$/, ''));
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
}

// ---------- responses ----------
// Owner Dec 16 2026 ("Anything that comes from wheel pros. put call for price"): every Wheel Pros item this proxy answers with
// (search, product, catalog, family, tires-for-wheel, the chat) goes out with no price and the label "Call for price". Checkout
// (web-checkout priceWheel) refuses a wheel with no price, so Wheel Pros items are sold by phone only. ATD items (sku A123456)
// are left alone. Env WHEELPROS_SHOW_PRICES=1 brings the prices back (then redeploy).
const showPrices = () => /^(1|on|true|yes)$/i.test(String(process.env.WHEELPROS_SHOW_PRICES || ''));
const CALL_PRICE = Object.freeze({ display: null, label: 'Call for price', map: null, msrp: null });
function hidePrices(v, depth = 0) {
  if (depth > 6 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) { for (const x of v) hidePrices(x, depth + 1); return v; }
  if (v.price && typeof v.price === 'object' && !Array.isArray(v.price) && 'display' in v.price && !/^A\d{4,9}$/.test(String(v.sku || ''))) {
    v.price = { ...CALL_PRICE }; delete v.compare;
  }
  for (const k of Object.keys(v)) if (k !== 'price' && v[k] && typeof v[k] === 'object') hidePrices(v[k], depth + 1);
  return v;
}
function send(res, status, body, cache) {
  if (status === 200 && !showPrices()) hidePrices(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', cache && status === 200 ? CACHE_OK : 'no-store');
  res.end(JSON.stringify(body));
}

// ---------- rate limit (best effort, per warm instance) ----------
const RL_WINDOW = 60000, RL_MAX = 90;
const hits = new Map();
function clientIp(req) {
  const h = req.headers || {};
  const xf = (h['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || h['x-real-ip'] || (req.socket && req.socket.remoteAddress) || 'unknown';
}
// Dec 24 2026: search crawlers render many item pages from a few IPs, hit 90/min and got 429s, which made tire pages
// look "not found" to Google (108 tire pages dropped as noindex). Known crawler user agents get a higher per-IP cap.
const RL_MAX_CRAWLER = 600;
const CRAWLER_UA = /(Googlebot|Google-InspectionTool|GoogleOther|AdsBot-Google|Storebot-Google|bingbot)/i;
function isCrawler(req) { const ua = ((req && req.headers) || {})['user-agent'] || ''; return CRAWLER_UA.test(ua); }
function rateLimited(req, now = Date.now()) {
  const ip = clientIp(req);
  const max = isCrawler(req) ? RL_MAX_CRAWLER : RL_MAX;
  let e = hits.get(ip);
  if (!e || now - e.start > RL_WINDOW) { e = { start: now, n: 0 }; hits.set(ip, e); }
  e.n++;
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > RL_WINDOW) hits.delete(k);
  return e.n > max ? Math.ceil((e.start + RL_WINDOW - now) / 1000) : 0;
}
const _resetRateLimit = () => hits.clear();

// ---------- param validation ----------
const RX = {
  type: /^(wheel|tire)$/,
  year: /^(19[0-9]{2}|20[0-9]{2}|2100)$/,
  text: /^[A-Za-z0-9 .,&()'\/+\-]{1,60}$/,
  brand: /^[A-Za-z\u00C0-\u017F0-9 .,&()'\/+\-]{1,200}$/, // wheel search: accents (König) and several brands at once
  sku: /^[A-Za-z0-9._+\-]{1,40}$/, // some Wheel Pros SKUs carry a plus sign (offset), e.g. U122200521+30
  bolt: /^[0-9]{1,2}[xX][0-9]{2,3}(\.[0-9]{1,2})?$/,
  num: /^-?[0-9]{1,3}(\.[0-9]{1,2})?$/,
  int: /^[0-9]{1,4}$/,
  bool: /^(true|false|1|0)$/,
  sortField: /^(brand|popularity|price|status|style|styleNumber|diameter)$/, // diameter: answered from the catalog (handlers.js catalogSearch)
  sortOrder: /^(asc|desc)$/i,
  avail: /^(ALL|LOCAL|AVAILABLE)$/i, // the only values Wheel Pros accepts; the default is AVAILABLE (in stock)
  flag: /^(1|0|true|false)$/,
};
// Returns {params} or {error:{error,param}}. Rejects unknown, duplicate and malformed params.
function validate(rawUrl, schema) {
  const u = new URL(rawUrl || '/', 'http://local');
  const params = {}, seen = new Set();
  for (const [k, v] of u.searchParams) {
    if (!Object.prototype.hasOwnProperty.call(schema, k)) return { error: { error: 'unknown_param', param: k } };
    if (seen.has(k)) return { error: { error: 'duplicate_param', param: k } };
    seen.add(k);
    if (v === '') continue;
    if (!schema[k].test(v)) return { error: { error: 'invalid_param', param: k } };
    params[k] = v;
  }
  return { params };
}
const truthy = v => v === '1' || v === 'true';

// ---------- token cache ----------
let tok = null; // {value, exp}
let fetchImpl = (...a) => fetch(...a);
const _setFetch = f => { fetchImpl = f; memo.clear(); };
const _resetToken = () => { tok = null; };

function jwtExp(t) {
  try { const p = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8')); return p.exp ? p.exp * 1000 : null; } catch { return null; }
}
async function timedFetch(url, opt, deadline) {
  const left = Math.max(1, deadline - Date.now());
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), left);
  try { return await fetchImpl(url, { ...opt, signal: ac.signal }); }
  catch (e) { if (ac.signal.aborted) { const err = new Error('timeout'); err.code = 'timeout'; throw err; } throw e; }
  finally { clearTimeout(t); }
}
async function getToken(cfg, deadline, force) {
  const now = Date.now();
  if (!force && tok && now < tok.exp - 5 * 60000) return tok.value;
  const r = await timedFetch(BASE + '/auth/v1/authorize', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ userName: cfg.username, password: cfg.password }),
  }, deadline);
  if (!r.ok) { console.warn('wheelpros auth refused: status ' + r.status); const e = new Error('auth_failed'); e.code = 'auth_failed'; e.status = r.status; throw e; }
  const j = await r.json().catch(() => ({}));
  const value = j.accessToken || j.token || j.access_token || j.idToken || (j.data && (j.data.accessToken || j.data.token));
  if (!value || typeof value !== 'string') { console.warn('wheelpros auth: 200 but no token field (keys: ' + Object.keys(j || {}).join(',') + ')'); const e = new Error('auth_failed'); e.code = 'auth_failed'; throw e; }
  const expIn = Number(j.expiresIn || j.expires_in || j.expiresInSeconds || 0);
  const exp = (expIn > 0 ? now + expIn * 1000 : null) || jwtExp(value) || now + 60 * 60000;
  tok = { value, exp };
  return value;
}

// In-process memo of upstream answers (per warm instance): the same Wheel Pros call within 10 min is answered from memory, and
// identical calls in flight at the same time share one request. Only successful answers are kept. Prices/stock are 10 min fresh.
const MEMO_TTL = 10 * 60000, MEMO_MAX = 400;
const memo = new Map(); // key -> { at, p }
const _resetMemo = () => memo.clear();
function upstream(cfg, path, opt = {}, deadline = Date.now() + TIMEOUT_MS) {
  const key = (opt.method || 'GET') + ' ' + path + ' ' + JSON.stringify(opt.query || null) + ' ' + JSON.stringify(opt.body || null);
  const now = Date.now(), hit = memo.get(key);
  if (hit && now - hit.at < MEMO_TTL) return hit.p.then(v => JSON.parse(JSON.stringify(v))); // callers may mutate: hand out a copy
  const p = upstreamRaw(cfg, path, opt, deadline);
  memo.set(key, { at: now, p });
  p.catch(() => { if (memo.get(key) && memo.get(key).p === p) memo.delete(key); });
  if (memo.size > MEMO_MAX) for (const [k, v] of memo) { if (memo.size <= MEMO_MAX * 0.8) break; if (now - v.at >= MEMO_TTL || memo.size > MEMO_MAX) memo.delete(k); }
  return p.then(v => JSON.parse(JSON.stringify(v)));
}
// GET/POST upstream JSON with bearer token; on 401 refresh the token once and retry.
async function upstreamRaw(cfg, path, { method = 'GET', query, body, quiet } = {}, deadline = Date.now() + TIMEOUT_MS) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString() : '';
  const url = BASE + path + (qs === '?' ? '' : qs);
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(cfg, deadline, attempt > 0);
    const r = await timedFetch(url, {
      method, headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }, deadline);
    if (r.status === 401 && attempt === 0) { tok = null; continue; }
    if (!r.ok) {
      // Log why Wheel Pros refused (path, status, their error text). No token, login or query string is logged.
      // opt.quiet = a status the caller expects (fit.js tries trim names; an unknown one answers 400).
      let why = ''; try { why = String(await r.text()).replace(/\s+/g, ' ').slice(0, 300); } catch { /* body unreadable */ }
      if (r.status !== quiet) console.warn('wheelpros upstream refused: ' + method + ' ' + path + ' status ' + r.status + ' type ' + ((r.headers && r.headers.get && r.headers.get('x-amzn-errortype')) || '-') + ' body ' + why);
      const e = new Error('upstream'); e.code = 'upstream'; e.status = (r.status === 500 && /product not found/i.test(why)) ? 404 : r.status; throw e; // Wheel Pros answers 500 for an unknown SKU
    }
    // a 200 that is not JSON (an HTML error / gateway page) is a bad upstream answer (502), not our own 500
    try { return await r.json(); } catch { console.warn('wheelpros upstream: ' + method + ' ' + path + ' answered 200 with a body that is not JSON'); const e = new Error('upstream'); e.code = 'upstream'; e.status = 502; throw e; }
  }
  const e = new Error('upstream'); e.code = 'upstream'; e.status = 401; throw e;
}
// A public JSON source that is not Wheel Pros (NHTSA model lists). No token is sent.
async function publicJson(url, deadline = Date.now() + TIMEOUT_MS) {
  const r = await timedFetch(url, { headers: { Accept: 'application/json' } }, deadline);
  if (!r.ok) { const e = new Error('upstream'); e.code = 'upstream'; e.status = r.status; throw e; }
  return r.json();
}
function sendError(res, e) {
  if (e.code === 'timeout') return send(res, 504, { error: 'upstream_timeout' });
  if (e.code === 'auth_failed') return send(res, 502, { error: 'upstream_auth_failed' });
  if (e.code === 'upstream' && e.status === 404) return send(res, 404, { error: 'not_found' });
  if (e.code === 'upstream') return send(res, 502, { error: 'upstream_error', status: e.status });
  console.error('wheelpros proxy error', e && e.message);
  return send(res, 500, { error: 'internal_error' });
}

// ---------- price rules ----------
const num = v => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return isFinite(n) && n > 0 ? n : null; };
function priceOf(prices, kind, currency = 'USD') {
  const arr = prices && prices[kind];
  if (!Array.isArray(arr)) return num(arr && arr.currencyAmount !== undefined ? arr.currencyAmount : arr);
  const hit = arr.find(p => p && (p.currencyCode || 'USD') === currency) || arr[0];
  return hit ? num(hit.currencyAmount) : null;
}
const round2 = n => Math.round(n * 100) / 100;
// display = max(MAP, cost*(1+markup)) when markup set; else MAP; else MSRP; else null ("Call for price").
// Wheels (listPrice = true, owner Dec 3 2026 "match tiredrop prices"): tiredroponline.com sells wheels at the Wheel Pros list
// price (checked on 13 part numbers), which is also the minimum advertised price on most of them, so a wheel shows
// max(MAP, list) when a list price exists and falls back to the rule above only when it does not.
const MIN_MARGIN = 1.08; // never advertise under cost + 8% (same floor as the ATD tire rule)
// Owner Dec 6 2026: "competitor pricing based off other sites". opts.tire: a tire starts at MAP when it has one (the big tire
// sites sit on MAP), else list. opts.lowest = the lowest fresh price on file from another site (table market_prices): we show
// the lower of ours and theirs, but never under MAP and never under cost + 8%. With no MAP and no cost on hand, no match is made.
// Owner Dec 10 2026: "i need the same $35 / $45 rule for the wheel pro tires" (same as the ATD tires on the site):
// a Wheel Pros tire with a dealer cost = cost + $35 (rim 20" and under) or + $45 (21" and up, or rim unknown), never under MAP,
// and no price-match-down. Amounts: env WHEELPROS_TIRE_ADD_UPTO20 / WHEELPROS_TIRE_ADD_OVER20 (dollars), defaults 35 / 45.
const envAdd = (k, d) => { const v = Number(process.env[k]); return process.env[k] != null && process.env[k] !== '' && isFinite(v) && v >= 0 && v <= 500 ? v : d; };
function tireAdd(rim) { return Number(rim) > 0 && Number(rim) <= 20 ? envAdd('WHEELPROS_TIRE_ADD_UPTO20', 35) : envAdd('WHEELPROS_TIRE_ADD_OVER20', 45); }
// Owner Dec 14 2026 (picked "Size tiers + free install on 4"): a wheel with a dealer cost = cost + $60 (rim 18" and under),
// + $80 (19-20"), + $110 (21-22"), + $150 (23" and up, or size unknown), per wheel, never under MAP. No list-price rule and no
// price-match-down for these. A set of 4 wheels includes mounting, balancing and install, said in the price label.
// Amounts: env WHEELPROS_WHEEL_ADD_UPTO18 / _UPTO20 / _UPTO22 / _OVER22 (dollars). WHEELPROS_WHEEL_RULE=off -> the old list-price rule.
const WHEEL_LABEL = 'each, installation included with a set of 4';
const wheelRuleOn = () => (process.env.WHEELPROS_WHEEL_RULE || '').toLowerCase() !== 'off';
function wheelAdd(rim) {
  const d = Number(rim);
  if (d > 0 && d <= 18) return envAdd('WHEELPROS_WHEEL_ADD_UPTO18', 60);
  if (d > 0 && d <= 20) return envAdd('WHEELPROS_WHEEL_ADD_UPTO20', 80);
  if (d > 0 && d <= 22) return envAdd('WHEELPROS_WHEEL_ADD_UPTO22', 110);
  return envAdd('WHEELPROS_WHEEL_ADD_OVER22', 150);
}
function computePrice(prices, markupPct, listPrice = false, opts = {}) {
  const map = priceOf(prices, 'map'), msrp = priceOf(prices, 'msrp'), cost = priceOf(prices, 'nip');
  let display = null;
  if (opts.wheel && wheelRuleOn()) {
    if (cost != null && cost > 0) display = round2(Math.max(map || 0, cost + wheelAdd(opts.rim)));
    else if (map != null && map > 0) display = round2(map);
    else if (msrp != null && msrp > 0) display = round2(msrp);
    return { display, label: display != null ? WHEEL_LABEL : 'Call for price', map, msrp };
  }
  if (opts.tire && cost != null && cost > 0) {
    display = round2(Math.max(map || 0, cost + tireAdd(opts.rim)));
    return { display, label: 'each', map, msrp };
  }
  if (opts.tire && map != null && map > 0) display = round2(map);
  else if (listPrice && msrp != null && !(cost != null && msrp <= cost)) display = round2(Math.max(map || 0, msrp)); // a list price at or under cost is bad data: use the markup rule
  else if (markupPct != null && cost != null) display = round2(Math.max(map || 0, cost * (1 + markupPct / 100)));
  else if (map != null) display = map;
  else if (msrp != null) display = msrp;
  const lowest = Number(opts.lowest);
  if (display != null && lowest > 0 && lowest < display && ((map != null && map > 0) || (cost != null && cost > 0))) {
    const floor = Math.max(map || 0, cost != null && cost > 0 ? cost * MIN_MARGIN : 0);
    display = round2(Math.max(lowest, floor));
  }
  return { display, label: display != null ? 'each' : 'Call for price', map, msrp };
}

// ---------- sanitizing ----------
const COST_KEY = /(^|_)(nip|cost|dealer|net|invoice|wholesale|margin)/i;
const COST_KEY2 = /(nip|cost|dealerprice|netprice|invoice|wholesale|margin)/i;
function stripCost(v, depth = 0) {
  if (depth > 6) return undefined;
  if (Array.isArray(v)) return v.map(x => stripCost(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (COST_KEY.test(k) || COST_KEY2.test(k) || k === 'prices' || k === 'price' || k === 'pricing') continue;
      o[k] = stripCost(x, depth + 1);
    }
    return o;
  }
  return v;
}

// ---------- normalizers ----------
const fnum = v => { if (v === null || v === undefined || v === '') return null; const n = parseFloat(v); return isFinite(n) ? n : null; };
const LOW_STOCK_MAX = 10; // 10 or fewer on hand = low stock
function stockOf(inv) {
  if (!inv) return { status: 'call', qty: null };
  const g = fnum(inv.globalStock), l = fnum(inv.localStock);
  const qty = g != null || l != null ? Math.max(g || 0, l || 0) : null;
  if (qty == null) return { status: 'call', qty: null };
  // Owner Dec 10 2026: only "In stock" and "Low stock"; low stock is 10 or fewer.
  return { status: qty > LOW_STOCK_MAX ? 'in_stock' : qty > 0 ? 'low' : 'call', qty };
}
function tireFromTitle(...texts) {
  for (const raw of texts) {
    const t = String(raw || '').toUpperCase();
    // "LT285/75R17", "275/40ZR17", "P255/70R17"
    let m = /(?:^|[^0-9.])(\d{3})\/(\d{2})\s?Z?R?F?\s?(\d{2}(?:\.5)?)(?![0-9])/.exec(t);
    // compact "LT27565R20", "26570R17"
    if (!m) m = /(?:^|[^0-9.])(\d{3})(\d{2})Z?R(\d{2}(?:\.5)?)(?![0-9])/.exec(t.replace(/[\s-]/g, ''));
    if (m) return { section: +m[1], aspectRatio: +m[2], rim: +m[3] };
  }
  return null;
}
// Wheel titles look like "BOOST 18X9 5X4.5/5 NB ..."; the words before the size are the model when properties.model is empty.
function wheelModelFromTitle(title) {
  const m = /^(.*?)\s+\d{2}(?:\.\d+)?X\d/i.exec(String(title || ''));
  return m && m[1].trim() ? m[1].trim() : null;
}
function normalizeItem(raw, cfg, full) {
  const p = raw.properties || {}, isTire = String(raw.skuType || '').toUpperCase() === 'TIRE';
  const type = isTire ? 'tire' : String(raw.skuType || '').toUpperCase() === 'WHEEL' ? 'wheel' : 'accessory';
  const brand = (raw.brand && (raw.brand.description || raw.brand.parent || raw.brand.code)) || null;
  const imgs = (raw.images || []).map(i => i && (i.imageUrlLarge || i.imageUrlOriginal || i.imageUrlMedium)).filter(Boolean);
  const first = raw.images && raw.images[0];
  // assets.wheelpros.com answers 404 for most "medium" (size=250) links; the large (size=500) link of the same photo works.
  const med = first && first.imageUrlMedium, big = first && (first.imageUrlLarge || first.imageUrlOriginal);
  const image = (med && /\/\/assets\.wheelpros\.com\//.test(med) && big ? big : (med || big)) || null;
  let size;
  if (isTire) {
    const t = tireFromTitle(p.tireSize, p.sizeDesc, raw.title) || {};
    const section = fnum(p.width) || t.section || null;
    size = { diameter: fnum(p.wheelDiameter) || t.rim || null, width: section, offset: null, boltPattern: null,
      aspectRatio: fnum(p.aspectRatio) || fnum(p.series) || t.aspectRatio || null, section };
  } else {
    size = { diameter: fnum(p.diameter), width: fnum(p.width), offset: fnum(p.offset),
      boltPattern: p.boltPattern && p.boltPattern !== 'BLANK' ? String(p.boltPattern) : (p.boltPattern || null), aspectRatio: null, section: null };
  }
  const sku = String(raw.sku || '');
  const cmp = Array.isArray(raw.__cmp) ? raw.__cmp.filter(c => c && c.retailer && c.price > 0) : []; // other sites' prices (handlers.attachMarket)
  const item = {
    sku, type, brand,
    name: [brand, p.model || (isTire ? raw.title : wheelModelFromTitle(raw.title))].filter(Boolean).join(' ') || raw.title || sku,
    image, images: imgs, size,
    finish: p.finish || null,
    price: computePrice(raw.prices, cfg.markupPct, type === 'wheel' || type === 'tire', { tire: isTire, wheel: type === 'wheel', rim: size.diameter, lowest: cmp.length ? Math.min(...cmp.map(c => c.price)) : null }), // tires too (owner Dec 3 'fix all needed'): cost + markup put Wheel Pros tires above their own list price
    stock: stockOf(raw.inventory),
    url: '/wheels-tires/?type=' + type + '&sku=' + encodeURIComponent(sku),
  };
  // Other sites' names and prices stay server-side: they set the price, the page does not show them (MARKET_SHOW=on to show).
  if (process.env.MARKET_SHOW === 'on' && cmp.length && item.price.display != null) item.compare = cmp.slice(0, 4).map(c => ({ retailer: String(c.retailer).slice(0, 40), price: Number(c.price), seen: String(c.seen || '').slice(0, 12) }));
  if (full) {
    item.title = raw.title || null;
    item.upc = raw.upc || null;
    item.model = p.model || null;
    item.brandInfo = raw.brand ? stripCost({ code: raw.brand.code, name: raw.brand.description, parent: raw.brand.parent }) : null;
    item.specs = stripCost(p);
  }
  return item;
}
const FACET_KEYS = { brand: ['brand', 'brands', 'brandDesc', 'brandDescription', 'brandName'], diameter: ['diameter', 'wheelDiameter', 'diameters'],
  width: ['width', 'widths'], finish: ['finish', 'finishes', 'finishCode'], boltPattern: ['boltPattern', 'boltPatterns', 'boltPatternMetric'] };
function bucketList(v) {
  const arr = Array.isArray(v) ? v : v && Array.isArray(v.buckets) ? v.buckets : v && Array.isArray(v.values) ? v.values
    : v && typeof v === 'object' ? Object.entries(v).map(([value, count]) => ({ value, count })) : [];
  return arr.map(b => typeof b === 'object' && b ? { value: String(b.value ?? b.key ?? b.name ?? b.label ?? ''), count: Number(b.count ?? b.doc_count ?? b.docCount ?? 0) || 0 }
    : { value: String(b), count: 0 }).filter(b => b.value);
}
function normalizeFacets(rawFacets, items) {
  const out = { brand: [], diameter: [], width: [], finish: [], boltPattern: [] };
  let src = rawFacets;
  if (Array.isArray(src)) src = Object.fromEntries(src.filter(f => f && (f.name || f.field || f.key)).map(f => [f.name || f.field || f.key, f.buckets || f.values || f.items || []]));
  if (src && typeof src === 'object') for (const [k, names] of Object.entries(FACET_KEYS)) {
    const hit = names.find(n => src[n] != null); if (hit) out[k] = bucketList(src[hit]);
  }
  // fall back to counting the current page when upstream sent no facets
  const derive = (k, get) => { if (out[k].length) return; const m = new Map(); for (const it of items) { const v = get(it); if (v != null && v !== '') m.set(String(v), (m.get(String(v)) || 0) + 1); } out[k] = [...m].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count); };
  derive('brand', i => i.brand); derive('diameter', i => i.size.diameter); derive('width', i => i.size.width); derive('finish', i => i.finish); derive('boltPattern', i => i.size.boltPattern);
  return out;
}

module.exports = {
  BASE, TIMEOUT_MS, config, isConfigured, originAllowed, applyCors, send, sendError, rateLimited, validate, RX, truthy,
  hidePrices, showPrices, getToken, upstream, timedFetch, publicJson, computePrice, wheelRuleOn, WHEEL_LABEL, priceOf, stripCost, normalizeItem, normalizeFacets, stockOf,
  _setFetch, _resetToken, _resetRateLimit, _resetMemo,
};
