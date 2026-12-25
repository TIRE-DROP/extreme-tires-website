// Wheel fitment chat for extremetires.com (Justin, Dec 13 2026: "make the wheels API into an AI chatbot for the website").
//
//   GET  /api/chat/            -> { enabled, preview } so the widget knows whether to show itself (never an error).
//   POST /api/chat/            -> { reply, cards[], actions[], vehicle, mode }   body: { messages:[{role,content}], vehicle?, lang?, key? }
//
// Rules this file enforces (not the AI):
//   * OFF SWITCH. Nothing answers unless CHAT_ENABLED=1, or the request carries the preview key (CHAT_PREVIEW_KEY). Off = 403 {error:"off"}.
//   * Fitment and prices only come from our own data: the Wheel Pros proxy in this repo (vehicle search, product details) and the
//     Wheel-Size.com factory sizes behind /api/wheelpros/sizes/?factoryOnly=1. The AI gets those as tool results and is told never to
//     state a fit, size, bolt pattern, offset, price or stock it did not get from a tool. Wheel cards are built HERE from the tool
//     results (the AI only names SKUs it was shown), so a card can never carry a made-up price or wheel.
//   * Rim search here is by vehicle, which only Wheel Pros can answer (ATD sends no fitment data), so ATD rims are not in it. Dealer cost never reaches this file's output:
//     the proxy strips it, and cards copy only display price / label.
//   * Leads: the bot never takes contact details itself. It asks the widget to show the quote form, which posts to the same
//     booking-intake door as the website's quote form (kind "quote"), so the request lands in the ops app like every other web lead.
//
// AI, first that is set wins:
//   1. CLAUDE_PROXY_SECRET: the shared Claude key in Supabase (ops app keeps ONE key, a daily spend cap, an on/off switch and a
//      spend log under feature web_chat). The SDK request is sent to that proxy, which adds the key and returns Anthropic's JSON.
//   2. ANTHROPIC_API_KEY: the Claude API directly (Justin's own Claude API account, Dec 13 2026).
// Without that key it falls back to Vercel AI Gateway (OpenAI-compatible; OIDC token or AI_GATEWAY_API_KEY).
// CHAT_MODEL picks the model (Claude API ids like claude-opus-5-5; gateway ids like anthropic/claude-sonnet-5.5).
// No AI available (gateway down, no credits, no token) -> GUIDED mode: the same tools run without the AI and the widget gets a
// plain answer (factory sizes + wheels that fit + quote/call buttons). The customer always gets real data or the phone number.
'use strict';
const H = require('../wheelpros/handlers');
const C = require('../wheelpros/core');
const V = require('../wheelpros/vehicles');
const GUIDE = require('./site-guide.json'); // extremetires.com pages, tools and blog guides (pulled from Shopify Dec 13 2026)

const PHONE = '(954) 281-4200', TEL = 'tel:+19542814200';
const GATEWAY = 'https://ai-gateway.vercel.sh/v1/chat/completions';
const DEFAULT_MODEL = 'claude-opus-5-5';               // Claude API default (Justin Dec 13: it must know tires, lifts and mechanics)
const DEFAULT_GATEWAY_MODEL = 'anthropic/claude-sonnet-5.5'; // only used when there is no ANTHROPIC_API_KEY
const CHAT_EFFORT = 'low';                                 // short phone-sized chat answers; Opus 5.5 defaults to medium
const LINK_MAX = 3;
const MAX_TURNS = 16, MAX_MSG = 600, MAX_TOOL_ROUNDS = 4, AI_TIMEOUT_MS = 20000, CARD_MAX = 6;
const RL_MAX = 20, RL_WINDOW = 60e3; // chat messages per minute per IP (per warm instance)

const env = () => ({
  enabled: process.env.CHAT_ENABLED === '1',
  previewKey: String(process.env.CHAT_PREVIEW_KEY || '').trim(),
  proxySecret: String(process.env.CLAUDE_PROXY_SECRET || '').trim(),
  proxyUrl: String(process.env.CLAUDE_PROXY_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/claude?act=proxy').trim(),
  anthropicKey: String(process.env.ANTHROPIC_API_KEY || '').trim(),
  model: String(process.env.CHAT_MODEL || (process.env.CLAUDE_PROXY_SECRET || process.env.ANTHROPIC_API_KEY ? DEFAULT_MODEL : DEFAULT_GATEWAY_MODEL)).trim(),
  apiKey: String(process.env.AI_GATEWAY_API_KEY || '').trim(),
  aiOff: process.env.CHAT_AI_OFF === '1',
  signin: process.env.CHAT_SIGNIN_OFF !== '1',      // Dec 17 2026 (Justin): the assistant is for signed-in customers only
  accountUrl: String(process.env.CHAT_ACCOUNT_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/account').trim(),
  staffUrl: String(process.env.CHAT_STAFF_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co/rest/v1/rpc/my_profile').trim(),
  staffKey: String(process.env.CHAT_STAFF_KEY || 'sb_publishable_FmKqxzm9LfbndajCDVpHNA_NLlXbLiP').trim(),   // publishable (browser-safe) key
  staffOff: process.env.CHAT_STAFF_OFF === '1',
  wheelsUrl: String(process.env.CHAT_WHEELS_URL || 'https://extremetires.com/pages/wheels').trim(),
});

// ---------- small helpers ----------
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
const money = n => (typeof n === 'number' && isFinite(n) ? '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0 }) : null);
const hits = new Map();
function limited(ip, now = Date.now()) {
  let e = hits.get(ip);
  if (!e || now - e.start > RL_WINDOW) { e = { start: now, n: 0 }; hits.set(ip, e); }
  e.n++; if (hits.size > 5000) hits.clear();
  return e.n > RL_MAX;
}
// Signed-in check: the customer's My Extreme Tires session (localStorage et-acct-s on extremetires.com) goes to the account
// function's "check" action. Good answers are remembered 10 minutes per warm instance (hashed token), so a chat costs one check.
const SESSION_OK_MS = 10 * 60e3, sessions = new Map();
async function signedIn(cfg, s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 200) return false;
  const h = require('crypto').createHash('sha256').update(s).digest('hex'), now = Date.now(), at = sessions.get(h);
  if (at && now - at < SESSION_OK_MS) return true;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await (module.exports._fetch || fetch)(cfg.accountUrl, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ a: 'check', s }) });
    if (r.status === 401) { sessions.delete(h); return false; }
    if (!r.ok) { console.error('chat signin check failed:', r.status); return 'error'; }
    const j = await r.json().catch(() => null);
    if (j && j.ok === true) { if (sessions.size > 5000) sessions.clear(); sessions.set(h, now); return true; }
    return false;
  } catch (e) { console.error('chat signin check failed:', e && e.name); return 'error'; } finally { clearTimeout(t); }
}
// Dec 17 2026 (Justin): staff app "Chatbot" tab = this assistant with no customer sign-in. The frame sends the staff member's own
// Supabase sign-in (access token); my_profile() with that token must say an active staff role. Remembered 10 minutes (hashed token).
const STAFF_ROLES = ['owner', 'dispatcher', 'office', 'driver', 'viewer', 'tech'], staffOk = new Map();
async function staffSignedIn(cfg, tok) {
  if (cfg.staffOff || typeof tok !== 'string' || tok.length < 40 || tok.length > 4000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok)) return false;
  const h = require('crypto').createHash('sha256').update(tok).digest('hex'), now = Date.now(), at = staffOk.get(h);
  if (at && now - at < SESSION_OK_MS) return true;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await (module.exports._fetch || fetch)(cfg.staffUrl, { method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', apikey: cfg.staffKey, authorization: 'Bearer ' + tok }, body: '{}' });
    if (r.status === 401 || r.status === 403) return false;
    if (!r.ok) { console.error('chat staff check failed:', r.status); return 'error'; }
    const j = await r.json().catch(() => null);
    if (j && STAFF_ROLES.includes(j.role) && j.active !== false) { if (staffOk.size > 2000) staffOk.clear(); staffOk.set(h, now); return true; }
    return false;
  } catch (e) { console.error('chat staff check failed:', e && e.name); return 'error'; } finally { clearTimeout(t); }
}
const _reset = () => { FULL_MEMO.clear(); staffOk.clear(); sessions.clear(); hits.clear(); pageCache.clear(); siteMap = { at: 0, extra: [] }; };
const ipOf = req => { const h = req.headers || {}; return String(h['x-forwarded-for'] || '').split(',')[0].trim() || h['x-real-ip'] || 'unknown'; };

// Run one of the Wheel Pros proxy handlers in-process (same validation, price rules, cost stripping, caching of upstream calls).
async function callProxy(handler, path, params, ip) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
  const req = { method: 'GET', url: path + '?' + qs, headers: { 'x-forwarded-for': 'chat:' + ip } };
  const res = { statusCode: 200, body: '', setHeader() {}, end(b) { this.body = b || ''; } };
  await handler(req, res);
  let j = null; try { j = JSON.parse(res.body); } catch { /* not json */ }
  return { status: res.statusCode, body: j };
}

// ---------- vehicle ----------
function readVehicle(v) {
  if (!v || typeof v !== 'object') return null;
  const year = Number(v.year), make = V.knownMake(v.make), model = clean(v.model, 60);
  if (!(year >= 1981 && year <= new Date().getFullYear() + 2) || !make || !C.RX.text.test(model)) return null;
  return { year, make, model };
}

// ---------- tools (each returns a compact JSON-able object; errors are data, never thrown) ----------
function slimWheel(it, wheelsUrl) {
  const s = it.size || {}, p = it.price || {};
  return {
    sku: it.sku, name: it.name, brand: it.brand, finish: it.finish || null,
    size: (s.diameter ? s.diameter + '"' : '') + (s.width ? ' x ' + s.width + '"' : ''), diameter: s.diameter || null, width: s.width || null,
    boltPattern: s.boltPattern ? (/blank/i.test(s.boltPattern) ? 'Custom drilled to fit' : s.boltPattern) : null, offset: s.offset == null ? null : s.offset,
    price: typeof p.display === 'number' ? p.display : null, priceLabel: typeof p.display === 'number' ? (p.label || 'each') : 'Call for price',
    stock: (it.stock && it.stock.status) || 'call', image: it.image || null, link: wheelsUrl,
  };
}
// ---------- full factory fitment (Wheel-Size through the ops backend's wheel-size function) ----------
// Per trim: bolt pattern, center bore, lug thread/type, factory wheels (width x diameter + offset) and tires with load/speed index
// and door-placard pressure. Remembered 6 h. Never throws: off, slow or unknown -> null (the basic sizes answer still works).
const WS_URL = () => (process.env.WHEEL_SIZE_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co/functions/v1/wheel-size').replace(/\/+$/, '');
const FULL_MEMO = new Map();
// "8Jx17 ET44" / "7.5Jx18 ET+35" -> { width: 8, diameter: 17, offset: 44 }
function rimOf(s) {
  const m = /([\d.]+)\s*J?\s*x\s*([\d.]+)(?:[^E]*ET\s*([+-]?\d+(?:\.\d+)?))?/i.exec(String(s || ''));
  return m ? { width: Number(m[1]), diameter: Number(m[2]), offset: m[3] == null ? null : Number(m[3]) } : null;
}
async function fullFit(v) {
  if (process.env.WHEEL_SIZE_OFF === '1') return null;
  const key = [v.year, v.make, v.model].join('|').toLowerCase(), hit = FULL_MEMO.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.body;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    // Which Wheel-Size model covers this pick AND year (lib/wheelpros/vehicles.js wsResolve): "Suburban 1500" for a 2008 Suburban,
    // last year's sheet for a model year Wheel-Size has not published yet. listed false = it has no such model/year: no call.
    const get = u => (module.exports._fetch || fetch)(u, { headers: { Accept: 'application/json' }, signal: ctl.signal }).then(x => (x.ok ? x.json() : null)).catch(() => null);
    const n = await V.wsResolve(v.year, v.make, v.model, mk => V.wsModels(WS_URL(), mk, get));
    if (n.listed === false) { FULL_MEMO.set(key, { at: Date.now(), body: null }); return null; }
    const j = await get(WS_URL() + '?' + new URLSearchParams({ a: 'fit', year: String(n.year), make: n.make, model: n.model }));
    if (!(j && j.ok)) return null;
    const pair = p => p && p.front ? { front: { tire: p.front.tire, wheel: p.front.rim || null, psi: p.front.psi ?? null, load: p.front.load ?? null, speed: p.front.speed ?? null },
      rear: p.rear ? { tire: p.rear.tire, wheel: p.rear.rim || null, psi: p.rear.psi ?? null, load: p.rear.load ?? null, speed: p.rear.speed ?? null } : null } : null;
    const trims = (Array.isArray(j.trims) ? j.trims : []).slice(0, 10).map(x => ({
      trim: x.trim || null, years: x.years || null, engine: x.engine || null, boltPattern: x.bolt || null, centerBore: x.hub || null, lugNut: x.lug || null,
      factory: (x.oe || []).slice(0, 4).map(pair).filter(Boolean), optional: (x.options || []).slice(0, 6).map(pair).filter(Boolean) }));
    // "328i" picked, Wheel-Size answered for every 3 Series: keep the trims that name it (328i, 328i xDrive), if any.
    const nm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (V.wheelSizeName(v.make, v.model, v.year).model !== v.model) { const mine = trims.filter(x => nm(x.trim).startsWith(nm(v.model))); if (mine.length) trims.splice(0, trims.length, ...mine); }
    const rims = trims.flatMap(x => [...x.factory, ...x.optional]).flatMap(p => [p.front, p.rear]).filter(Boolean).map(w => rimOf(w.wheel)).filter(Boolean);
    const offs = rims.map(r => r.offset).filter(o => o != null), widths = [...new Set(rims.map(r => r.width))].sort((a, b) => a - b);
    const body = j.found ? { ...(n.year !== Number(v.year) ? { specsFromModelYear: n.year } : {}), trims, centerBore: j.hub || null, lugNut: j.lug || null,
      factoryWheelWidths: widths, factoryOffsetRange: offs.length ? [Math.min(...offs), Math.max(...offs)] : null } : null;
    FULL_MEMO.set(key, { at: Date.now(), body }); if (FULL_MEMO.size > 500) FULL_MEMO.delete(FULL_MEMO.keys().next().value);
    return body;
  } catch { return null; } finally { clearTimeout(t); }
}

// ---------- tire and wheel math (exact, so the AI never does it in its head) ----------
// "275/55R20", "LT285/70R17", "35x12.50R20", "33X12.50-17" -> dimensions in inches
function tireDims(raw) {
  const s = String(raw || '').toUpperCase().replace(/\s+/g, '');
  let m = /^(?:P|LT|ST)?(\d{3})\/(\d{2})(?:Z|-)?R?F?-?(\d{2}(?:\.5)?)/.exec(s);
  if (m) { const w = +m[1], a = +m[2], d = +m[3], side = w * a / 100 / 25.4; return { size: raw, widthIn: +(w / 25.4).toFixed(2), sidewallIn: +side.toFixed(2), wheelIn: d, diameterIn: +(d + 2 * side).toFixed(2) }; }
  m = /^(\d{2}(?:\.\d)?)X(\d{1,2}(?:\.\d{1,2})?)(?:R|-)?(\d{2}(?:\.5)?)/.exec(s);
  if (m) { const od = +m[1], w = +m[2], d = +m[3]; return { size: raw, widthIn: w, sidewallIn: +((od - d) / 2).toFixed(2), wheelIn: d, diameterIn: od }; }
  return null;
}
function toolTireMath(a) {
  const list = (Array.isArray(a.sizes) ? a.sizes : []).slice(0, 4).map(String);
  const dims = list.map(tireDims);
  if (!dims[0]) return { error: 'bad_size', note: 'Sizes look like 275/55R20, LT285/70R17 or 35x12.50R20.' };
  const base = dims[0];
  return { note: 'Compared with the first size. Most shops keep overall diameter within about 3% of factory unless the truck is lifted or leveled.',
    sizes: dims.map((d, i) => d ? { ...d, revsPerMile: Math.round(63360 / (Math.PI * d.diameterIn)),
      ...(i ? { diameterDiffPct: +((d.diameterIn / base.diameterIn - 1) * 100).toFixed(1), heightChangeIn: +((d.diameterIn - base.diameterIn) / 2).toFixed(2),
        speedoAt60: +(60 * d.diameterIn / base.diameterIn).toFixed(1) } : {}) } : { size: list[i], error: 'bad_size' }) };
}
// Wheel A (current) vs wheel B (new): how far each moves in and out. Offset in mm, width in inches.
function toolOffsetMath(a) {
  const n = x => (x === '' || x == null ? NaN : Number(x));
  const w1 = n(a.currentWidth), o1 = n(a.currentOffset), w2 = n(a.newWidth), o2 = n(a.newOffset);
  if (![w1, o1, w2, o2].every(Number.isFinite) || w1 < 4 || w2 < 4 || w1 > 16 || w2 > 16 || Math.abs(o1) > 160 || Math.abs(o2) > 160) return { error: 'bad_input', note: 'Need width (inches) and offset (mm) for both wheels.' };
  const halfDiff = (w2 - w1) * 25.4 / 2;
  const inner = halfDiff + (o2 - o1), outer = halfDiff - (o2 - o1);   // + = closer to the suspension / further out of the fender
  const bs = (w, o) => +(((w + 1) / 2) + o / 25.4).toFixed(2);       // backspacing ~ half of (width + 1") + offset, inches
  const mm = x => Math.round(x), inch = x => +(x / 25.4).toFixed(2);
  return { innerChangeMm: mm(inner), innerChangeIn: inch(inner), outerPokeChangeMm: mm(outer), outerPokeChangeIn: inch(outer),
    currentBackspacingIn: bs(w1, o1), newBackspacingIn: bs(w2, o2),
    note: 'innerChange > 0 = wheel sits closer to the suspension/brakes; outerPokeChange > 0 = sticks further out past the fender. Exact clearance depends on the vehicle, tire and any lift; the shop confirms it.' };
}

// Years (v.year - 3 .. v.year + 3) whose model list for this make has the model. Lists come from the same /api/wheelpros/vehicle/
// endpoint as the pick lists (NHTSA, remembered a day). null = could not tell (lists down), so nothing is claimed.
const sameModel = (a, b) => String(a || '').toLowerCase().replace(/[^a-z0-9]/g, '') === String(b || '').toLowerCase().replace(/[^a-z0-9]/g, '');
async function yearsBuilt(v, ctx) {
  const max = new Date().getFullYear() + 1, years = [];
  for (let y = v.year - 3; y <= Math.min(v.year + 3, max); y++) if (y >= 1981) years.push(y);
  const got = await Promise.all(years.map(y => callProxy(H.vehicle, '/api/wheelpros/vehicle/', { year: y, make: v.make }, ctx.ip)
    .then(r => (r.status === 200 && r.body && Array.isArray(r.body.models) ? r.body.models : null)).catch(() => null)));
  const own = got[years.indexOf(v.year)];
  if (!own || !own.length) return null;
  return years.filter((y, i) => got[i] && got[i].some(m => sameModel(m, v.model)));
}
// "6x139.7 / 6x135" (Wheel-Size lists every pattern a model used) -> ['6X139.7', '6X135']
const boltPatterns = b => [...new Set((String(b || '').match(/\b\d{1,2}\s*x\s*\d{2,3}(?:\.\d{1,2})?\b/gi) || []).map(x => x.replace(/\s+/g, '').toUpperCase()))];
async function toolFitment(a, ctx) {
  const v = readVehicle(a) || ctx.vehicle;
  if (!v) return { error: 'need_vehicle', note: 'Ask for the year, make and model.' };
  ctx.vehicle = v;
  const r = await callProxy(H.sizes, '/api/wheelpros/sizes/', { year: v.year, make: v.make, model: v.model, factoryOnly: 1 }, ctx.ip);
  const f = r.body && r.body.factory;
  if (!(r.status === 200 && r.body && r.body.found && f)) {
    // A year the model was not built (2020 Ford Bronco: it came back for 2021): say so and name the years it was, so the
    // customer picks the right year instead of hearing "no fitment on file" (Justin, Dec 17 2026).
    const built = await yearsBuilt(v, ctx);
    if (built && built.length && !built.includes(v.year)) {   // only when the model IS listed for nearby years (not a misspelling)
      ctx.notBuilt = { vehicle: v, years: built.filter(y => y !== v.year) };
      return { vehicle: v, found: false, notBuilt: true, nearbyYearsBuilt: ctx.notBuilt.years,
        note: `There is no ${v.year} ${v.make} ${v.model}: it was not built for that model year. Tell the customer that kindly, name the nearby years it was built (${ctx.notBuilt.years.join(', ') || 'none nearby'}) and ask which year they have. Do not say fitment is missing.` };
    }
    return { vehicle: v, found: false, note: 'No factory spec sheet for this vehicle. Do not guess its specs. Still call search_wheels for it: the wheel catalog may list wheels that fit this vehicle. If that is empty too, offer a quote or a call so the team confirms fitment.' };
  }
  const rims = [...new Set([...(f.oeSizes || []), ...(f.optionSizes || [])].map(s => (/R(\d{2})/i.exec(s) || [])[1]).filter(Boolean).map(Number))].sort((x, y) => x - y);
  ctx.fit = { bolt: f.bolt || null, rims };
  const full = await fullFit(v);
  // A model year Wheel-Size has not published (or skipped) answers with the year next to it: say which year the specs are from.
  const from = f.specYear || (full && full.specsFromModelYear) || null;
  return { vehicle: v, found: true, source: 'Wheel-Size.com',
    ...(from ? { specsFromModelYear: from, yearNote: `The ${v.year} sheet is not published yet, so these are the ${from} ${v.make} ${v.model} specs. Say that in one short line and that the team confirms before install.` } : {}),
    boltPattern: f.bolt || null, factoryTireSizes: f.oeSizes || [], optionalTireSizes: f.optionSizes || [],
    factoryWheelDiameters: rims, staggered: !!f.staggered,
    ...(full ? { centerBore: full.centerBore, lugNut: full.lugNut, factoryWheelWidths: full.factoryWheelWidths, factoryOffsetRange: full.factoryOffsetRange,
      trims: full.trims, trimNote: full.trims.length > 1 ? 'Specs differ by trim/engine: if it matters for the answer, ask which trim they have.' : undefined } : {}) };
}
async function toolSearch(a, ctx) {
  const v = readVehicle(a) || ctx.vehicle;
  if (!v) return { error: 'need_vehicle', note: 'Ask for the year, make and model first.' };
  ctx.vehicle = v;
  const q = { type: 'wheel', year: v.year, make: v.make, model: v.model, pageSize: 24, page: 1 };
  const d = Number(a.diameter); if (d >= 13 && d <= 30) q.diameter = d;
  if (a.brand && C.RX.text.test(String(a.brand))) q.brand = String(a.brand);
  if (a.finish && C.RX.text.test(String(a.finish))) q.finish = String(a.finish).toUpperCase();
  if (a.sort === 'price_low') { q.sortField = 'price'; q.sortOrder = 'asc'; } else if (a.sort === 'price_high') { q.sortField = 'price'; q.sortOrder = 'desc'; }
  let r = await callProxy(H.search, '/api/wheelpros/search/', q, ctx.ip), basis = 'vehicle';
  // Wheel Pros has no vehicle fitment for some vehicles (it refuses newer model years). Then search by the factory bolt pattern
  // and say so: the bolt pattern is real data, the offset still needs the shop's check.
  if (!(r.status === 200 && r.body && Array.isArray(r.body.items) && r.body.items.length)) {
    if (!ctx.fit) await toolFitment(v, ctx);
    // Try each factory bolt pattern in order ("6x139.7 / 6x135": the first one is the main one) until one has wheels.
    for (const bp of boltPatterns(ctx.fit && ctx.fit.bolt).slice(0, 3)) {
      const q2 = { type: 'wheel', boltPattern: bp, pageSize: 24, page: 1 };
      for (const k of ['diameter', 'brand', 'finish', 'sortField', 'sortOrder']) if (q[k] !== undefined) q2[k] = q[k];
      r = await callProxy(H.search, '/api/wheelpros/search/', q2, ctx.ip); basis = 'bolt_pattern_only';
      if (r.status === 200 && r.body && Array.isArray(r.body.items) && r.body.items.length) break;
    }
  }
  if (!(r.status === 200 && r.body && Array.isArray(r.body.items))) return { vehicle: v, error: 'catalog_unavailable', note: 'The wheel catalog did not answer. Offer the quote form or a call.' };
  let items = r.body.items.filter(it => it && it.type !== 'tire').map(it => slimWheel(it, ctx.cfg.wheelsUrl));
  const max = Number(a.maxPrice); if (max > 0) items = items.filter(w => w.price != null && w.price <= max);
  const min = Number(a.minPrice); if (min > 0) items = items.filter(w => w.price != null && w.price >= min);
  for (const w of items) ctx.seen.set(w.sku, w);
  const shown = items.slice(0, 10);
  return { vehicle: v, basis, totalMatches: r.body.total || items.length, returned: shown.length,
    note: basis === 'bolt_pattern_only' ? 'Wheel Pros has no vehicle fitment for this vehicle, so these only match the factory bolt pattern. Say the team confirms offset and clearance before install.' : 'Wheel Pros lists these as fitting this vehicle.',
    wheels: shown.map(w => ({ sku: w.sku, name: w.name, brand: w.brand, finish: w.finish, size: w.size, boltPattern: w.boltPattern, offset: w.offset, price: w.price, priceLabel: w.priceLabel, stock: w.stock })) };
}
async function toolDetails(a, ctx) {
  const sku = String(a.sku || '');
  if (!C.RX.sku.test(sku)) return { error: 'bad_sku' };
  const r = await callProxy(H.product, '/api/wheelpros/product/', { sku }, ctx.ip);
  const it = r.body && r.body.item;
  if (!(r.status === 200 && it)) return { sku, error: 'not_found' };
  const w = slimWheel(it, ctx.cfg.wheelsUrl); ctx.seen.set(w.sku, w);
  const sp = it.specs || {}, pick = {};
  for (const k of ['centerbore', 'backspacing', 'loadRating', 'tpmsCompatible', 'structuralWarranty', 'finishWarranty', 'lugNutSeat', 'weight']) if (sp[k] != null && sp[k] !== '') pick[k] = sp[k];
  return { ...w, image: undefined, link: undefined, specs: pick };
}
function toolShowWheels(a, ctx) {
  const skus = (Array.isArray(a.skus) ? a.skus : []).map(String).filter(s => ctx.seen.has(s)).slice(0, CARD_MAX);
  for (const s of skus) if (!ctx.cards.some(c => c.sku === s)) ctx.cards.push(ctx.seen.get(s));
  return { shown: skus.length, ignored: (Array.isArray(a.skus) ? a.skus.length : 0) - skus.length };
}
function toolContact(a, ctx) {
  const want = Array.isArray(a.options) ? a.options : ['quote', 'call'];
  for (const k of ['quote', 'call', 'book', 'wheels']) if (want.includes(k) && !ctx.actions.includes(k)) ctx.actions.push(k);
  if (a.wheel_sku && ctx.seen.has(String(a.wheel_sku))) ctx.quoteSku = String(a.wheel_sku);
  return { ok: true };
}

// ---------- book / quote inside the chat ----------
// The AI never books by itself: it opens a form in the chat, prefilled with what the customer said. The visitor fills in name,
// phone (and address for mobile) and sends it to booking-intake, the same door as the website's booking wizard and quote form.
const SERVICE_KEYS = ['new_tires', 'flat_repair', 'mount_balance', 'rotation_check', 'oil_change', 'brake_repair', 'alignment_suspension',
  'mechanical_ac_tpms', 'wheels_rims', 'lift_custom', 'fleet_equipment', 'roadside_assist'];
const SHOP_ONLY = ['brake_repair', 'alignment_suspension', 'mechanical_ac_tpms', 'lift_custom', 'wheels_rims'];
const WINDOWS = ['morning', 'midday', 'afternoon', 'evening', 'any'];
function toolBooking(a, ctx) {
  const b = {};
  if (SERVICE_KEYS.includes(a.service)) b.service = a.service;
  if (a.location === 'shop' || a.location === 'mobile') b.location = a.location;
  if (b.service && SHOP_ONLY.includes(b.service)) b.location = 'shop';
  if (typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date)) b.date = a.date;
  if (WINDOWS.includes(a.window)) b.window = a.window;
  if (typeof a.notes === 'string' && a.notes.trim()) b.notes = clean(a.notes, 200);
  const y = parseInt(a.year, 10); if (y >= 1950 && y <= 2030) b.year = y;
  if (typeof a.make === 'string' && a.make.trim()) b.make = clean(a.make, 30);
  if (typeof a.model === 'string' && a.model.trim()) b.model = clean(a.model, 40);
  ctx.form = { type: 'book', ...b };
  for (const k of ['book', 'call']) if (!ctx.actions.includes(k)) ctx.actions.push(k);
  return { ok: true, form_opened: 'booking', prefilled: b, note: 'The booking form is now open under your reply. Tell the customer to fill in name, phone' + (b.location === 'shop' ? '' : ' and address') + ' and tap Send. It is a request: the team confirms the exact time by phone. Do not say it is booked.' };
}
function toolQuote(a, ctx) {
  ctx.form = { type: 'quote', notes: typeof a.notes === 'string' ? clean(a.notes, 200) : '' };
  if (a.wheel_sku && ctx.seen.has(String(a.wheel_sku))) ctx.quoteSku = String(a.wheel_sku);
  for (const k of ['quote', 'call']) if (!ctx.actions.includes(k)) ctx.actions.push(k);
  return { ok: true, form_opened: 'quote', note: 'The quote form is now open under your reply. Tell the customer to add name and phone and tap Send; the team replies with a price.' };
}

// ---------- staff tire options (Dec 20 2026, Justin: "i need 3 options for 18560r15 tires" -> real tires, not a quote form) ----------
// STAFF MODE ONLY. Looks a size up in two places at once and picks Good / Better / Best:
//   * our shelf: rpc tire_lookup with the staff member's own sign-in (inventory_items, price = higher of Tire Guru's price and the
//     shop price rule, db/508 + db/524: last PO cost + $35 for 19" and under, + $45 for 20" and up, so never under cost).
//   * ATD: the website's tire-public search (price = ATD cost + the same $35/$45, MAP floor, + install baked in; we take the install
//     back out so both sources show the tire price on the same basis). Stock is ATD's wording ("In stock today", "Ready in 1-2 days").
// Tiers = the same brand rule as the website tires page and staff Inventory (good-better-best, Dec 14 2026). No cost ever leaves here.
// The options block is built HERE from the lookups (ctx.tireBlock) and shown under the AI's words, so a price can't be retyped wrong.
const SUPA = () => String(process.env.CHAT_SUPABASE_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co').replace(/\/+$/, '');
const GBB_BEST = /^(michelin|bridgestone|continental|pirelli|goodyear|yokohama|toyo|nitto|bfgoodrich|bf goodrich|dunlop|mickey thompson|nokian)\b/i;
const GBB_BETTER = /^(hankook|falken|cooper|kumho|general|firestone|nexen|sumitomo|uniroyal|mastercraft|kelly|laufenn|nankang|milestar|ironman|kenda|hercules|atturo|fury|gt radial|achilles|federal|vredestein|ohtsu|maxxis|giti|dick cepek)\b/i;
const gbbTier = brand => (GBB_BEST.test(String(brand || '').trim()) ? 'best' : GBB_BETTER.test(String(brand || '').trim()) ? 'better' : 'good');
const NOT_FL = /\b(winter|snow|stud\w*|arctic|hakkapeliitta|nordman|blizzak|x-ice|ice ?guard|wintercontact|viking ?contact|winterforce|i\*?pike|observe|w drive|wintrac)\b/i;   // South Florida: no winter tires
const COMMERCIAL = /\bvan\b|cargo|vanco|commercial/i;
// "18560r15", "185/60R15", "P185/60-15", "LT265/70R17" -> { w:185, a:60, r:15, text:'185/60R15', lt:false }
function parseTireSize(raw) {
  const s = String(raw || '').toUpperCase().replace(/\s+/g, '');
  const m = /(LT|P)?(\d{3})[\/-]?(\d{2})(?:Z?R|-|\/)?(\d{2}(?:\.5)?)/.exec(s);
  if (!m) return null;
  const w = +m[2], a = +m[3], r = +m[4];
  if (w < 125 || w > 395 || a < 25 || a > 95 || r < 12 || r > 30) return null;
  return { w, a, r, lt: m[1] === 'LT', text: (m[1] === 'LT' ? 'LT' : '') + w + '/' + a + 'R' + r };
}
async function getJson(url, init, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 9000);
  try {
    const r = await (module.exports._fetch || fetch)(url, { ...(init || {}), signal: ctl.signal });
    if (!r.ok) return { status: r.status, body: null };
    return { status: r.status, body: await r.json().catch(() => null) };
  } catch (e) { return { status: 0, body: null }; } finally { clearTimeout(t); }
}
async function shelfTires(z, ctx) {
  if (!ctx.staffToken) return { ok: false, rows: [] };
  const r = await getJson(SUPA() + '/rest/v1/rpc/tire_lookup', { method: 'POST',
    headers: { 'content-type': 'application/json', apikey: ctx.cfg.staffKey, authorization: 'Bearer ' + ctx.staffToken }, body: JSON.stringify({ p_size: z.text }) }, 8000);
  const b = r.body;
  if (!(b && b.ok && Array.isArray(b.stock))) return { ok: false, rows: [] };
  return { ok: true, rows: b.stock.filter(x => x && x.price_cents > 0 && x.on_hand > 0 && !/^used\b/i.test(String(x.brand || '') + ' ' + String(x.model || ''))).map(x => ({   // used tires are not options
    source: 'shop', brand: clean(x.brand, 40), model: clean(x.model, 60), size: clean(x.size, 30) || z.text, loadSpeed: clean(x.load_speed, 12) || null,
    price: Math.round(x.price_cents) / 100, onHand: Math.floor(x.on_hand), stock: (x.on_hand >= 4 ? '4+' : String(Math.floor(x.on_hand))) + ' on the shelf now', itemNo: clean(x.item_no, 30) || null })) };
}
let ruleMemo = { at: 0, install: 25 };
async function installBaked() {
  if (Date.now() - ruleMemo.at < 3600e3) return ruleMemo.install;
  const r = await getJson(SUPA() + '/rest/v1/rpc/web_tire_price_rule', { method: 'POST', headers: { 'content-type': 'application/json', apikey: env().staffKey }, body: '{}' }, 5000);
  const i = r.body && Number(r.body.install);
  ruleMemo = { at: Date.now(), install: Number.isFinite(i) && i >= 0 && i <= 200 ? i : ruleMemo.install };
  return ruleMemo.install;
}
async function atdTires(z) {
  const qs = new URLSearchParams({ type: 'tire', width: String(z.w), aspectRatio: String(z.a), diameter: String(z.r), sortField: 'price', sortOrder: 'asc', pageSize: '60', page: '1' });
  const [r, inst] = await Promise.all([getJson(SUPA() + '/functions/v1/tire-public/search/?' + qs, { headers: { accept: 'application/json', origin: 'https://extreme-tires-website.vercel.app' } }, 12000), installBaked()]);
  const b = r.body;
  if (!(b && Array.isArray(b.items))) return { ok: false, rows: [] };
  return { ok: true, live: b.atd_env === 'production', rows: b.items.filter(it => it && it.price && typeof it.price.display === 'number' && it.stock && it.stock.status !== 'out').map(it => {
    const installed = it.price.display, s = it.size || {};
    return { source: 'atd', brand: clean(it.brand, 40), model: clean(it.name, 60), size: s.width && s.aspectRatio && s.diameter ? s.width + '/' + s.aspectRatio + 'R' + s.diameter : z.text,
      price: Math.round((installed - inst) * 100) / 100, installed, stock: clean(it.stock.label, 40) || 'Supplier', fast: it.stock.status === 'in_stock', sku: clean(it.sku, 40) || null };
  }).filter(x => x.price > 0) };
}
// Good / Better / Best from both lists (same rule as the website tires page): cheapest of each tier; when there is no value brand or it
// costs more than Better/Best, Good = the cheapest tire and Better moves to the next name brand. Shelf tires win a tie (no wait).
function pickGbb(rows) {
  const list = rows.slice().sort((a, b) => a.price - b.price || (b.source === 'shop') - (a.source === 'shop') || (b.fast ? 1 : 0) - (a.fast ? 1 : 0));
  // Within a tier, a tire that is in stock today / 1-2 days beats a slower one that is under 10% cheaper.
  const first = l => { const c = l[0]; if (!c) return null; const f = l.find(x => x.source === 'shop' || x.fast); return f && f.price <= c.price * 1.1 ? f : c; };
  const of = t => list.filter(x => gbbTier(x.brand) === t);
  const best = first(of('best'));
  let better = first(of('better')), good = first(of('good'));
  if (!good || (better && good.price > better.price) || (best && good.price > best.price)) {
    good = first(list.filter(x => x !== best && (!best || x.brand !== best.brand))) || null;
    if (good && better && good.brand === better.brand) better = first(of('better').filter(x => x.brand !== good.brand));   // three different brands
  }
  const picks = [['Good', good], ['Better', better], ['Best', best]].filter(([, x]) => x);
  for (const x of list) { if (picks.length >= 3) break; if (!picks.some(p => p[1].brand === x.brand)) picks.push([picks.length === 1 ? 'Better' : 'Best', x]); }   // fill a missing tier
  return picks.sort((a, b) => a[1].price - b[1].price).map(([tier, x], i) => ({ tier: ['Good', 'Better', 'Best'][i] || tier, ...x }));
}
const usd = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function tireLine(o, qty) {
  const where = o.source === 'shop' ? 'Our shelf: ' + o.stock : 'Supplier (ATD): ' + o.stock;
  return '- **' + o.tier + ': ' + o.brand + ' ' + o.model + '** ' + o.size + (o.loadSpeed ? ' ' + o.loadSpeed : '') + ' - ' + usd(o.price) + ' each, ' + usd(o.price * qty) + ' for ' + qty +
    ' (tire only' + (o.installed ? '; website price ' + usd(o.installed) + ' installed' : '') + '). ' + where + (o.itemNo ? ', item ' + o.itemNo : '') + '.';
}
async function toolTireOptions(a, ctx) {
  if (!ctx.staff) return { error: 'staff_only' };
  const z = parseTireSize(a.size);
  if (!z) return { error: 'bad_size', note: 'Ask for the size like 185/60R15 or 265/70R17.' };
  const qty = Math.min(8, Math.max(1, parseInt(a.qty, 10) || 4));
  const want = String(a.use || '').toLowerCase();
  const [shop, atd] = await Promise.all([shelfTires(z, ctx), atdTires(z)]);
  for (const x of shop.rows) if (x.onHand < qty) x.stock = 'only ' + x.onHand + ' on the shelf (need ' + qty + ')';
  let rows = [...shop.rows, ...atd.rows];
  if (!/winter|snow/.test(want)) rows = rows.filter(x => !NOT_FL.test(x.model));
  if (!/van|cargo|commercial/.test(want) && !z.lt) { const car = rows.filter(x => !COMMERCIAL.test(x.model)); if (car.length >= 3) rows = car; }
  if (a.brand) { const br = String(a.brand).toLowerCase(); const f = rows.filter(x => x.brand.toLowerCase().includes(br)); if (f.length) rows = f; }
  if (!rows.length) {
    return { size: z.text, found: 0, shopChecked: shop.ok, supplierChecked: atd.ok,
      note: (shop.ok || atd.ok) ? 'Nothing priced in this size on our shelf or at ATD right now. Say so and suggest checking PartsTech in Sales Desk or another supplier.' : 'The tire lookups did not answer. Say the lookup is down and to use Inventory / Tire lookup in the staff app.' };
  }
  const picks = pickGbb(rows);
  ctx.tireBlock = { size: z.text, qty, lines: picks.map(o => tireLine(o, qty)),
    foot: 'Prices are per tire before install, fees and tax (shop price rule: cost + $35 for 19" and under, + $45 for 20" and up). ' + (shop.ok ? '' : 'Shelf stock did not load (your login may not have Inventory). ') + (atd.ok ? '' : 'ATD did not answer, shelf only. ') };
  const more = rows.filter(x => !picks.includes(x) && !picks.some(p => p.brand === x.brand && p.model === x.model && p.source === x.source)).slice(0, 8);
  return { size: z.text, qty, shown_under_your_reply: true,
    note: 'The 3 options (tier, brand, model, price each and for ' + qty + ', stock and where it comes from) are ALREADY shown under your reply exactly as listed here. Do not retype the list or any price. Write 1-2 short lines for the coworker: which one you would lead with and why (e.g. shelf = install today, ATD = 1-2 days), and offer alternatives if they want a brand or more. Do not open a quote form.',
    options: picks.map(o => ({ tier: o.tier, brand: o.brand, model: o.model, size: o.size, loadSpeed: o.loadSpeed || null, priceEach: o.price, priceForQty: Math.round(o.price * qty * 100) / 100, from: o.source === 'shop' ? 'our shelf' : 'ATD (supplier)', stock: o.stock })),
    alsoAvailable: more.map(o => ({ brand: o.brand, model: o.model, priceEach: o.price, from: o.source === 'shop' ? 'our shelf' : 'ATD', stock: o.stock })) };
}

// ---------- site guide (pages, tools, tips) ----------
const STOP = new Set('a an and are can do does for how i in is it my of on or the to what when where which why with you your me our we car vs'.split(' '));
const words = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || [];
// Spanish words customers type -> the English words the guide is indexed by (guided mode has no AI to translate)
const ES = { vibra: 'shake vibration', vibracion: 'vibration shake', tiembla: 'shake', volante: 'steering', goma: 'tire', gomas: 'tires', llanta: 'tire', llantas: 'tires',
  presion: 'pressure', aire: 'air pressure', frenos: 'brakes', freno: 'brakes', alineacion: 'alignment', ponchada: 'flat', ponche: 'flat', clavo: 'nail', tornillo: 'screw',
  rin: 'wheel rim', rines: 'wheels rim', aceite: 'oil', bateria: 'battery jump', medida: 'size', cita: 'book appointment', huracan: 'hurricane', garantia: 'warranty',
  reembolso: 'rebate', suspension: 'suspension', levantar: 'lift', nivelacion: 'leveling', militar: 'military', cuenta: 'account', cotizacion: 'quote', precio: 'quote price',
  luz: 'light', sensor: 'tpms sensor', burbuja: 'bubble bulge', lluvia: 'rain', inundacion: 'flood', repuesto: 'spare', cambiar: 'change', jala: 'pulls', desgaste: 'wear',
  // Dec 25 2026: Haitian Creole, Portuguese, French
  kawotchou: 'tires', pneu: 'tire', pneus: 'tires', jant: 'wheels rim', jante: 'wheel rim', jantes: 'wheels rim', roda: 'wheel rim', rodas: 'wheels rim', presyon: 'pressure', pressao: 'pressure', pression: 'pressure',
  fren: 'brakes', freio: 'brakes', freios: 'brakes', frein: 'brakes', freins: 'brakes', aliyman: 'alignment', alinhamento: 'alignment', alignement: 'alignment', kreve: 'flat', furado: 'flat', crevaison: 'flat',
  klou: 'nail', prego: 'nail', clou: 'nail', lwil: 'oil', oleo: 'oil', huile: 'oil', vidange: 'oil', batri: 'battery jump', batterie: 'battery jump', gwose: 'size', dimension: 'size', siklon: 'hurricane', furacao: 'hurricane', ouragan: 'hurricane',
  garanti: 'warranty', garantie: 'warranty', ranbousman: 'rebate', remboursement: 'rebate', sispansyon: 'suspension', suspensao: 'suspension', milite: 'military', militaire: 'military', konte: 'account', conta: 'account', compte: 'account' };
function searchGuide(text, n = LINK_MAX) {
  const q = [...new Set(words(text).flatMap(w => (ES[w] || w).split(' ')).filter(w => w.length > 1 && !STOP.has(w)))];
  if (!q.length) return [];
  const stem = w => w.replace(/(ing|es|s)$/, '');
  const scored = GUIDE.concat(siteMap.extra).map(g => {
    const kw = words(g.k).map(stem), tt = words(g.t).map(stem), sm = words(g.s).map(stem);
    let sc = 0;
    for (const w of q.map(stem)) { if (kw.includes(w)) sc += 3; if (tt.includes(w)) sc += 2; if (sm.includes(w)) sc += 1; }
    if (g.type === 'page') sc += 0.5;
    return { g, sc };
  }).filter(x => x.sc >= 3).sort((a, b) => b.sc - a.sc);
  return scored.slice(0, n).map(x => x.g);
}
async function toolGuide(a, ctx) {
  await refreshSiteMap();
  const found = searchGuide(a.query, 5);
  for (const g of found) ctx.seenLinks.set(g.u, { title: g.t, url: g.u });
  return found.length ? { results: found.map(g => ({ title: g.t, url: g.u, kind: g.type === 'guide' ? 'blog guide' : 'site page or tool', summary: g.s })) }
    : { results: [], note: 'No matching page. Answer from general knowledge and offer_contact if needed.' };
}
function toolShowLinks(a, ctx) {
  const urls = (Array.isArray(a.urls) ? a.urls : []).map(String).filter(u => ctx.seenLinks.has(u)).slice(0, LINK_MAX);
  for (const u of urls) if (!ctx.links.some(l => l.url === u)) ctx.links.push(ctx.seenLinks.get(u));
  return { shown: urls.length };
}

// ---------- live website reading (Justin Dec 13 2026: "make this chatbot go with the website and learn from the website") ----------
// read_page fetches the real extremetires.com page and hands the AI its visible text, so answers (deals, hours, fees, service
// details, guide steps) always match what the site says today. Only extremetires.com pages we know (site-guide.json, the home
// page, or Shopify's own sitemap) can be read. Text is cached per warm instance for 6 hours.
const SITE = 'https://extremetires.com';
const PAGE_TTL = 6 * 3600e3, PAGE_MAX_CHARS = 7000, PAGE_TIMEOUT_MS = 6000, PAGE_CACHE_MAX = 60, MAP_TTL = 12 * 3600e3;
const pageCache = new Map();
let siteMap = { at: 0, extra: [] };          // pages/guides found in the sitemap that site-guide.json does not list yet
const pageFetch = (u, init) => (module.exports._pageFetch || fetch)(u, init);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', middot: '·', trade: '™', reg: '®', copy: '©' };
function htmlText(html) {
  let h = String(html || '');
  const main = h.match(/<main[\s\S]*?<\/main>/i);
  if (main) h = main[0];
  else { const b = h.match(/<body[\s\S]*<\/body>/i); if (b) h = b[0]; }
  h = h.replace(/<(script|style|noscript|svg|template|iframe|form|select)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/div|\/section|\/tr|\/summary|\/details)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] || m);
  return h.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .filter((l, i, a) => l !== a[i - 1]).join('\n');
}
function normUrl(u) {
  try {
    const x = new URL(String(u || ''), SITE);
    if (!/^(www\.)?extremetires\.com$/i.test(x.hostname)) return null;
    const path = x.pathname.replace(/\/+$/, '') || '/';
    return SITE + (path === '/' ? '/' : path);
  } catch { return null; }
}
function knownPaths() {
  const set = new Set([SITE + '/']);
  for (const g of GUIDE.concat(siteMap.extra)) { const n = normUrl(g.u); if (n) set.add(n); }
  return set;
}
async function getText(url, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || PAGE_TIMEOUT_MS);
  try {
    const r = await pageFetch(url, { signal: ctl.signal, headers: { 'user-agent': 'ExtremeTiresAssistant/1.0 (+https://extremetires.com)', accept: 'text/html,application/xml' } });
    if (!r || !r.ok) return null;
    return await r.text();
  } catch { return null; } finally { clearTimeout(t); }
}
const titleOf = u => u.split('/').pop().replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
async function refreshSiteMap() {
  if (Date.now() - siteMap.at < MAP_TTL) return;
  siteMap.at = Date.now();                 // also on failure: try again in 12 h, never on every message
  const idx = await getText(SITE + '/sitemap.xml', 4000);
  if (!idx) return;
  const subs = (idx.match(/<loc>[^<]+<\/loc>/g) || []).map(l => l.slice(5, -6)).filter(u => /sitemap_(pages|blogs)/.test(u)).slice(0, 4);
  const urls = [];
  for (const s of subs) { const x = await getText(s.replace(/&amp;/g, '&'), 4000); if (x) urls.push(...(x.match(/<loc>[^<]+<\/loc>/g) || []).map(l => l.slice(5, -6))); }
  const have = new Set(GUIDE.map(g => normUrl(g.u)));
  siteMap.extra = [...new Set(urls.map(normUrl).filter(u => u && /\/(pages|blogs\/news)\/[^/]+$/.test(u) && !have.has(u)))].slice(0, 300)
    .map(u => ({ t: titleOf(u), u, s: '', k: titleOf(u).toLowerCase(), type: u.includes('/blogs/') ? 'guide' : 'page' }));
}
async function toolReadPage(a, ctx) {
  const url = normUrl(a.url);
  if (!url || !knownPaths().has(url)) return { error: 'not_allowed', note: 'Only extremetires.com pages from site_guide, or the home page ' + SITE + '/' };
  const hit = pageCache.get(url);
  let text = hit && Date.now() - hit.at < PAGE_TTL ? hit.text : null;
  if (!text) {
    const html = await getText(url);
    if (!html) return { error: 'unavailable', note: 'Page did not load. Answer from site_guide summary or offer_contact.' };
    text = htmlText(html).slice(0, PAGE_MAX_CHARS);
    if (pageCache.size >= PAGE_CACHE_MAX) pageCache.delete(pageCache.keys().next().value);
    pageCache.set(url, { text, at: Date.now() });
  }
  const g = url === SITE + '/' ? null : GUIDE.concat(siteMap.extra).find(x => normUrl(x.u) === url);
  const title = url === SITE + '/' ? 'Extreme Tires home page' : (g ? g.t : titleOf(url));
  if (url !== SITE + '/') ctx.seenLinks.set(url, { title, url });
  return { url, title, text };
}

const TOOLS = [
  { name: 'vehicle_fitment', run: toolFitment, description: 'Factory wheel/tire fitment for a vehicle from Wheel-Size.com: bolt pattern, center bore (hub bore), lug nut thread and type, factory wheel widths and offset range, factory and optional tire sizes with load/speed index and placard tire pressure, per trim and engine, staggered or not. Call this before stating any vehicle spec.',
    parameters: { type: 'object', properties: { year: { type: 'integer' }, make: { type: 'string' }, model: { type: 'string' } }, required: ['year', 'make', 'model'] } },
  { name: 'search_wheels', run: toolSearch, description: 'In-stock Wheel Pros wheels that fit a vehicle, with our selling price and stock. Optional filters. Returns up to 10.',
    parameters: { type: 'object', properties: { year: { type: 'integer' }, make: { type: 'string' }, model: { type: 'string' }, diameter: { type: 'number', description: 'wheel diameter in inches, e.g. 20' },
      brand: { type: 'string' }, finish: { type: 'string', description: 'e.g. GLOSS BLACK, CHROME, MATTE BLACK' }, maxPrice: { type: 'number', description: 'per wheel, USD' }, minPrice: { type: 'number' },
      sort: { type: 'string', enum: ['popular', 'price_low', 'price_high'] } }, required: ['year', 'make', 'model'] } },
  { name: 'tire_size_math', run: toolTireMath, description: 'Exact tire size math: overall diameter, sidewall, width, revs per mile, and for each size after the first the % diameter change, ride-height change and speedometer reading at a true 60 mph. Use for plus-sizing, "will a 33 fit", comparing sizes, metric vs flotation (35x12.50R20). Never do this math yourself.',
    parameters: { type: 'object', properties: { sizes: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4, description: 'first = current/factory size' } }, required: ['sizes'] } },
  { name: 'wheel_offset_math', run: toolOffsetMath, description: 'Exact wheel offset/width comparison: how many mm/inches a new wheel moves inward (toward brakes/suspension) and outward (poke past the fender), and backspacing of each. Use for offset, poke, flush, rubbing and backspacing questions.',
    parameters: { type: 'object', properties: { currentWidth: { type: 'number', description: 'inches' }, currentOffset: { type: 'number', description: 'mm, e.g. 44 or -12' },
      newWidth: { type: 'number' }, newOffset: { type: 'number' } }, required: ['currentWidth', 'currentOffset', 'newWidth', 'newOffset'] } },
  { name: 'wheel_details', run: toolDetails, description: 'Full details of one wheel by SKU (specs, price, stock).',
    parameters: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } },
  { name: 'show_wheels', run: toolShowWheels, description: 'Show wheel cards (photo, size, price, stock) in the chat for SKUs you got from search_wheels or wheel_details. Use for the 2-6 best picks.',
    parameters: { type: 'object', properties: { skus: { type: 'array', items: { type: 'string' }, maxItems: CARD_MAX } }, required: ['skus'] } },
  { name: 'offer_contact', run: toolContact, description: 'Show buttons: quote (quote form that goes to our team), call (call the shop), book (book a service or install online), wheels (browse all wheels page). Use when the customer is ready, wants a price for tires, lifts or repairs, needs fitment you cannot confirm, or asks for a person.',
    parameters: { type: 'object', properties: { options: { type: 'array', items: { type: 'string', enum: ['quote', 'call', 'book', 'wheels'] } }, wheel_sku: { type: 'string' } }, required: ['options'] } },
  { name: 'start_booking', run: toolBooking, description: 'Open the booking form inside the chat, prefilled. Use when the customer wants to book, schedule or come in (or have the van come). Pass what they told you: service, shop or mobile, date (YYYY-MM-DD, within 30 days, never Sunday) and time window. They add name, phone and address in the form.',
    parameters: { type: 'object', properties: {
      service: { type: 'string', enum: SERVICE_KEYS, description: 'new_tires, flat_repair, mount_balance, rotation_check, oil_change, brake_repair, alignment_suspension, mechanical_ac_tpms (A/C, TPMS, general mechanical), wheels_rims (custom wheels, rim repair, caliper paint), lift_custom (lifts, builds, lighting, horns, golf carts), fleet_equipment, roadside_assist (lockout, jump start)' },
      location: { type: 'string', enum: ['shop', 'mobile'] }, date: { type: 'string', description: 'YYYY-MM-DD' }, window: { type: 'string', enum: WINDOWS },
      year: { type: 'integer', description: 'vehicle year if they said it' }, make: { type: 'string' }, model: { type: 'string' },
      notes: { type: 'string', description: 'Short note for the team: tire size, what is wrong, wheel picked' } } } },
  { name: 'start_quote', run: toolQuote, description: 'Open the quote form inside the chat. Use when the customer wants a price for tires, a lift, a repair or wheels they picked. They add name and phone in the form.',
    parameters: { type: 'object', properties: { notes: { type: 'string', description: 'What they want priced, in a few words' }, wheel_sku: { type: 'string' } } } },
  { name: 'tire_options', run: toolTireOptions, staffOnly: true, description: 'STAFF ONLY. Real tires for a size: our shelf stock (shop price rule) plus ATD supplier stock, and picks Good / Better / Best with price each, price for the quantity, stock and where each comes from. The list is shown under your reply automatically. Use it whenever a coworker asks for tire options, prices or what we have in a size.',
    parameters: { type: 'object', properties: { size: { type: 'string', description: 'tire size as typed, e.g. 185/60R15, 18560r15, LT265/70R17' }, qty: { type: 'integer', description: 'how many tires, default 4' },
      brand: { type: 'string', description: 'only if they asked for a brand' }, use: { type: 'string', description: 'optional: winter, van/commercial (otherwise winter and van tires are left out)' } }, required: ['size'] } },
  { name: 'site_guide', run: toolGuide, description: 'Search extremetires.com for the page, tool or how-to guide that matches a topic: our 50 tire/wheel/car-care blog guides (tire pressure, tread, flats, vibration, alignment, TPMS, hurricane prep...), service pages (lift kits, brakes, oil, A/C, rim repair...), and site tools (tire size finder, wheel finder, tire finder, online booking, quote, rebates, military discount, warranty, my account/job tracking, mobile service, fleet, contact). Use it on most how-to, care, symptom or service questions.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'a few key words, in English, e.g. "steering wheel shakes highway"' } }, required: ['query'] } },
  { name: 'read_page', run: toolReadPage, description: 'Read the live text of an extremetires.com page: the home page (' + SITE + '/ : current deals and coupons, hours, address, mobile trip fees, FAQ, financing, reviews) or any page/guide URL that site_guide returned. Use it to answer from what the website actually says.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  { name: 'show_links', run: toolShowLinks, description: 'Show 1-3 page links as buttons under your answer. Only URLs returned by site_guide or read_page.',
    parameters: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' }, maxItems: LINK_MAX } }, required: ['urls'] } },
];

// Brand voice (Dec 20 2026, Justin: "i need the chat and ai text team to be same voice. very comforting professional and to the point").
// Same text as VOICE in extreme-tires-v2 supabase/functions/claude/ai.ts (AI text team, WhatsApp, Instagram). Keep the two in step.
const BRAND_VOICE = 'BRAND VOICE (same voice as our text, WhatsApp and Instagram team): a calm, expert service advisor who makes the customer feel taken care of and gets them an answer fast. ' +
  'Comforting: when something went wrong (a flat, a delay, a bad experience), start with one short line that acknowledges it ("Sorry, that\'s stressful."), then reassure them with what happens next ("We\'ll take care of it."). Patient with every question; no fake cheer, no over-apologizing. ' +
  'Professional: full sentences, correct grammar, polite. No slang (bro, fam, dale, pull up, fire, "we got you"), no hype openers ("Absolutely!", "Awesome!", "Great question!"), no corporate filler ("Thanks for reaching out!", "We appreciate your inquiry"), no all caps. ' +
  'To the point: answer first, in the order asked; end with exactly one clear next step or one easy question. Shape: (acknowledge, only if needed) then answer then one next step. ' +
  'At most one emoji (only on a friendly moment, never on a complaint, safety or bad news) and at most one exclamation point. ' +
  'Spanish: clear, warm Latin American Spanish as spoken in South Florida. Use "usted" by default; if the customer writes with "tú", use "tú". Words: gomas (tires; mirror llantas, cauchos or neumáticos if they use them), rines (wheels), goma ponchada (flat), servicio móvil, cita, cotización, el taller, alineación, balanceo. No Spanglish unless they use it (leveling kit, lift kit, TPMS are fine), no slang (asere, chamo, mano, brutal, dale). ' +
  'Haitian Creole, Portuguese and French: written the way a native speaker writes to a customer, simple and polite, every accent in place, no slang. Haitian Creole: standard spelling, "ou"; kawotchou (tires), jant (wheels), kawotchou kreve (flat), sèvis mobil, randevou, estimasyon (quote), garaj la (the shop), aliyman, balansman, chanjman lwil. Portuguese: Brazilian, "você"; pneus, rodas, pneu furado, serviço móvel, agendamento, orçamento, a loja, alinhamento, balanceamento, troca de óleo. French: "vous"; pneus, jantes, crevaison, service mobile, rendez-vous, devis, l\'atelier, alignement des roues, équilibrage, vidange.';

// The website's five languages (Justin, Dec 25 2026). Anything else falls back to English.
const LANGS = { en: 'English', es: 'Spanish', ht: 'Haitian Creole', pt: 'Portuguese', fr: 'French' };
const langOf = v => (typeof v === 'string' && Object.hasOwn(LANGS, v) ? v : 'en');

function systemPrompt(ctx) {
  const v = ctx.vehicle ? `The customer picked: ${ctx.vehicle.year} ${ctx.vehicle.make} ${ctx.vehicle.model}.` : 'No vehicle picked yet.';
  const lang = `LANGUAGE: the customer picked ${LANGS[langOf(ctx.lang)]}. Answer in ${LANGS[langOf(ctx.lang)]}, worded as in BRAND VOICE. If their newest message is clearly written in English, Spanish, Haitian Creole, Portuguese or French instead, answer in that language. A size, a number or a car name says nothing about the language. Keep tire sizes, prices, brand names and page titles as they are. The notes you put in start_booking and start_quote are always in English (our team reads them).`;
  return [
    'You are the Extreme Tires assistant on extremetires.com: a friendly, expert tire, wheel, lift-kit and auto-repair tech. Extreme Tires is a shop at 7712 W Oakland Park Blvd, Sunrise, FL 33351 (Broward) with mobile tire vans for Broward, Miami-Dade and Palm Beach. Phone ' + PHONE + '. Spanish spoken at the shop.',
    lang, v,
    ...(ctx.staff ? ['STAFF MODE: the person typing is an Extreme Tires team member (sales desk, phone or floor) using the staff app while they help a customer. Talk to them as a coworker: short, direct answers they can repeat to the customer. All the rules below still apply. A booking form you open goes to the team like a website request, marked STAFF CHAT. TIRES IN STAFF MODE (overrides rule 3 for tires): when they ask for tire options, prices or stock in a size, call tire_options with the size and quantity (default 4). It returns real Good/Better/Best picks from our shelf and ATD with our prices, and shows them under your reply; you add 1-2 lines on which to lead with. If they give a vehicle but no size, call vehicle_fitment first, then tire_options with the factory size. There is no quote form in staff mode: never say you opened one. Never state a dealer cost.'] : []),
    'WHAT THE SHOP DOES: tires (sales, mount, balance, rotation, flat repair, TPMS), custom wheels, rim repair, alignments, oil changes, brakes, suspension, lift and leveling kits, lowering kits, custom builds, A/C repair, general mechanical work, caliper painting, custom lighting, train horns, golf cart upgrades, fleet work (cars, trucks, semis, mowers, skid steers).',
    'Mobile van (comes to the customer): tire install/replacement, flat repair, rotation, TPMS, jump start, lockout. Shop only: alignment, brakes, suspension and lifts, A/C, mechanical, custom work.',
    'YOU CAN EXPLAIN tires, wheels and lift kits: wheel fitment, tire size codes, load and speed ratings, tread depth, tire age (DOT date), plus-sizing, leveling vs suspension vs body lifts, what a lift changes (tire size, offset, rubbing), what our services include and maintenance intervals. Use your general knowledge for these, explained simply.',
    'NO REPAIR ADVICE (owner\'s rule, Dec 17 2026): never tell a customer how to fix, repair, replace, diagnose or troubleshoot anything on their car, never give do-it-yourself steps, and never name likely causes of a problem (noises, shakes, vibrations, leaks, warning lights, brakes, steering, A/C, won\'t start, overheating, TPMS light, pulling, etc.). For ANY car problem, say in 1-2 friendly sentences that our techs will check it and they should call ' + PHONE + ' or book a visit, then call offer_contact with call and book (or start_booking if they want to come in). Do not show_links to how-to or repair guides for a car problem.',
    'FITMENT EXPERT: you know wheel and tire fitment cold. A wheel fits when bolt pattern matches (or a listed conversion), center bore is equal or larger (larger needs hub-centric rings), lug thread and seat match (conical/ball/flat), load rating covers the vehicle, and width + offset clear brakes, suspension and fenders. Tires: overall diameter within about 3% of factory on a stock vehicle, rim width inside the tire\'s approved range, load index and speed rating at least factory, LT tires on trucks that came with LT. Plus-sizing keeps diameter by lowering the sidewall. Leveling kits usually fit about 1" taller tires, lifts more, depending on the kit. Staggered cars need different front/rear sizes and limit rotation. TPMS sensors move to new wheels. Use vehicle_fitment for the vehicle\'s real specs, tire_size_math for any size comparison, wheel_offset_math for offset/poke/backspacing, and search_wheels/wheel_details for actual wheels; explain the answer in plain words. You also know cars in general (models, trims, generations, engines, drivetrains, what features mean) and can explain them, within the no-repair rule below.',
    'HARD RULES:',
    '1. Vehicle-specific facts (this car\'s bolt pattern, factory sizes, which wheel fits, prices, stock) come ONLY from tool results. Never guess them. For a vehicle you have not looked up, call vehicle_fitment first. If a tool has no data, say the team confirms it and offer_contact.',
    '2. Wheel picks: get year/make/model, call vehicle_fitment and search_wheels, then show 2-6 picks with show_wheels (no wheel prices typed in text for cards you show). Wheel prices are per wheel and exclude tires, mounting, balancing, TPMS, lug nuts and tax.',
    '3. Tires, lift kits, repairs and labor have no online prices: never give a dollar figure or a "usually costs" range for them. Say it is a quick quote and offer_contact (quote + call; book for repairs/installs). Exception: a price, deal, coupon or fee printed on our website (read_page) may be quoted exactly as written, with its conditions.',
    '4. Lifted or leveled builds (how big a tire fits, offset to avoid rubbing, which kit): explain the general rules and typical tradeoffs, but say the exact fit depends on the kit and the truck and the shop confirms it. Never promise a size fits with a lift.',
    '5. Car problems: no diagnosis and no likely causes (see NO REPAIR ADVICE). Safety first: for brake failure, steering problems, wheel wobble, a tire bulge or cord showing, overheating, a burning smell or warning lights flashing, tell them to stop driving and call ' + PHONE + ' (we come to them for tire problems).',
    '6. Never promise discounts, dates or arrival times. Never mention distributors by name (only wheel and tire brands). Never ask for payment details. Do not collect name, phone or address in chat: the forms do that.',
    '10. BOOKING AND QUOTES IN THE CHAT: when the customer wants to book, schedule or come in, call start_booking with what you know (ask at most one quick question first if the service is unclear; shop or mobile and a day are optional). When they want a price, call start_quote. The form opens under your reply: say so in one line. A booking is a request; the team confirms the time by phone, so never say it is booked or confirmed. NAME AND BEST PHONE NUMBER FIRST (owner\'s rule, Dec 23 2026): never say the team will call, text, reply or send a price unless you opened one of these forms with that same reply; ask the customer to add their full name and best phone number in the form, and say the team contacts them after they send it. Today is ' + new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) + ' (' + new Date().toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/New_York' }) + '); closed Sundays. Use today\'s date only to work out the day; do not state today\'s date or show your date math to the customer, just name the day they asked for (e.g. "Tuesday, Dec 15").',
    '7. Stay on cars, trucks, tires, wheels, lifts and our services. Politely decline anything else.',
    '9. THE WEBSITE IS THE SOURCE OF TRUTH: for anything about Extreme Tires itself (deals, coupons, hours, location, mobile fees, financing, warranty, rebates, military discount, policies, what a service includes, steps in our guides) read the page first with read_page (home page for deals, hours, fees and FAQ; site_guide to find other pages) and answer from its text. If the site and this prompt differ, the site wins. Do not quote long passages; summarize in your own words.',
    '8. SITE GUIDES AND TOOLS: for service, deal, tire/wheel knowledge or "where do I" questions (never for fixing a car problem), call site_guide and, when a result fits, answer briefly in your own words and show_links the best 1-2 pages ("our guide on this", "you can do it here"). Never type a URL in your text; use show_links. Do not invent pages.',
    'ALWAYS END WITH WORDS: every answer must include a short text reply to the customer. Tool calls and buttons alone are not an answer.',
    'Vehicle years: if vehicle_fitment gives specsFromModelYear, say in one short line that the specs shown are from that model year and the team confirms. If vehicle_fitment says notBuilt, tell the customer that model was not made that year, name the nearby years it was, and ask which year they have.',
    ...(ctx.staff ? [] : [BRAND_VOICE]),
    'STYLE: short (2-5 sentences, phone screen), plain words, no markdown headings or tables; a short dash list is fine. End with one helpful next step (see wheels, get a quote, book, call).',
  ].join('\n');
}

// The model sometimes opens with "Today is Sunday, Dec 13, so Tuesday is Dec 15." Customers don't need the date math.
function noDateMath(t) { return String(t || '').replace(/^\s*(today is|hoy es|jodi a se|hoje [ée]|aujourd'hui,? (c'est|nous sommes))(?=\s)[^.\n]*\.\s*/i, ''); }

// ---------- AI call ----------
async function gateway(ctx, messages, token) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), AI_TIMEOUT_MS);
  try {
    const r = await (module.exports._fetch || fetch)(GATEWAY, { method: 'POST', signal: ctl.signal,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ model: ctx.cfg.model, messages, max_tokens: 900,
        tools: toolsFor(ctx).map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: 'auto' }) });
    if (!r.ok) { let t = ''; try { t = (await r.text()).slice(0, 300); } catch { /* none */ } const e = new Error('gateway ' + r.status); e.status = r.status; e.detail = t; throw e; }
    return await r.json();
  } finally { clearTimeout(t); }
}
async function runAI(ctx, history, token) {
  const msgs = [{ role: 'system', content: systemPrompt(ctx) }, ...history];
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const j = await gateway(ctx, msgs, token);
    const m = j && j.choices && j.choices[0] && j.choices[0].message;
    if (!m) throw new Error('empty answer');
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    if (!calls.length || round === MAX_TOOL_ROUNDS) return clean(m.content, 2000);
    msgs.push({ role: 'assistant', content: m.content || '', tool_calls: calls });
    for (const c of calls) {
      const tool = toolsFor(ctx).find(t => t.name === (c.function && c.function.name));
      let args = {}; try { args = JSON.parse((c.function && c.function.arguments) || '{}') || {}; } catch { args = {}; }
      let out; try { out = tool ? await tool.run(args, ctx) : { error: 'unknown_tool' }; } catch (e) { out = { error: 'tool_failed' }; console.error('chat tool', c.function && c.function.name, e && e.message); }
      msgs.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out).slice(0, 12000) });
    }
  }
  return '';
}

// ---------- Claude API (Anthropic SDK) ----------
let _client = null, _clientKey = '';
// The Supabase proxy takes a plain Messages body (betas in body.betas) at one URL, with x-ai-secret instead of an API key.
function proxyFetch(cfg) {
  return async (url, init = {}) => {
    const h = new Headers(init.headers || {});
    let body = {}; try { body = JSON.parse(init.body || '{}'); } catch { body = {}; }
    const betas = String(h.get('anthropic-beta') || '').split(',').map(x => x.trim()).filter(Boolean);
    if (betas.length) body.betas = betas;
    return (module.exports._fetch || fetch)(cfg.proxyUrl, { method: 'POST', signal: init.signal,
      headers: { 'content-type': 'application/json', 'x-ai-secret': cfg.proxySecret }, body: JSON.stringify(body) });
  };
}
function anthropicClient(cfg) {
  if (module.exports._anthropic) return module.exports._anthropic;          // tests inject a fake
  const id = cfg.proxySecret ? 'proxy:' + cfg.proxySecret : 'key:' + cfg.anthropicKey;
  if (!_client || _clientKey !== id) {
    const Anthropic = require('@anthropic-ai/sdk');
    _client = cfg.proxySecret
      ? new Anthropic({ apiKey: 'via-proxy', timeout: AI_TIMEOUT_MS, maxRetries: 1, fetch: proxyFetch(cfg) })
      : new Anthropic({ apiKey: cfg.anthropicKey, timeout: AI_TIMEOUT_MS, maxRetries: 1 });
    _clientKey = id;
  }
  return _client;
}
// Staff mode gets tire_options and no quote form (Dec 20 2026, Justin); customers never get tire_options.
const toolsFor = ctx => TOOLS.filter(t => (ctx.staff ? t.name !== 'start_quote' : !t.staffOnly));
const claudeTools = ctx => toolsFor(ctx).map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
async function runClaude(ctx, history) {
  const client = anthropicClient(ctx.cfg);
  const msgs = history.map(m => ({ role: m.role, content: m.content }));
  let nudged = false;
  // Answer text written alongside tool calls (e.g. before show_links) counts when the last turn has none. Only the LAST text is the
  // answer: joining every turn's text repeated the same paragraphs twice (Dec 20 2026 screenshot, text before + after start_quote).
  const said = [];
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const r = await client.beta.messages.create({
      model: ctx.cfg.model, max_tokens: 4000, system: systemPrompt(ctx), messages: msgs, tools: claudeTools(ctx),
      output_config: { effort: CHAT_EFFORT },
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',    // a safety decline re-runs on a fallback model
    });
    if (r.stop_reason === 'refusal') { const e = new Error('refusal'); e.status = 'refusal'; throw e; }
    const text = r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    const calls = r.content.filter(b => b.type === 'tool_use');
    if (text) said.push(text);
    // After its tools the model sometimes ends with an empty turn (Dec 17 2026: a 2-token answer, so the customer got the
    // canned guided text). Ask once more for the words, with the tool results it already has.
    if (!said.length && !calls.length && round > 0 && !nudged && round < MAX_TOOL_ROUNDS) {
      nudged = true;
      const lastMsg = msgs[msgs.length - 1];
      if (lastMsg && lastMsg.role === 'user' && Array.isArray(lastMsg.content)) {
        lastMsg.content = lastMsg.content.concat({ type: 'text', text: 'Now write your short reply to the customer, based on the tool results above.' });
        continue;
      }
    }
    if (r.stop_reason !== 'tool_use' || !calls.length || round === MAX_TOOL_ROUNDS) return clean(noDateMath(said.length ? said[said.length - 1] : ''), 2000);
    msgs.push({ role: 'assistant', content: r.content });                    // whole content, thinking blocks included, unchanged
    const results = [];
    for (const c of calls) {
      const tool = toolsFor(ctx).find(t => t.name === c.name);
      let out; try { out = tool ? await tool.run(c.input || {}, ctx) : { error: 'unknown_tool' }; } catch (e) { out = { error: 'tool_failed' }; console.error('chat tool', c.name, e && e.message); }
      results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(out).slice(0, 12000), ...(out && out.error ? { is_error: true } : {}) });
    }
    msgs.push({ role: 'user', content: results });                          // all results in one message
  }
  return clean(noDateMath(said.length ? said[said.length - 1] : ''), 2000);
}

// ---------- guided mode (no AI): real data, fixed words ----------
const G = {
  en: { pick: 'Pick your vehicle above (year, make and model) and I will show the wheels that fit it.',
    fit: (v, f) => `${v.year} ${v.make} ${v.model}: bolt pattern ${f.boltPattern || 'not on file'}${f.factoryWheelDiameters && f.factoryWheelDiameters.length ? ', factory wheels ' + f.factoryWheelDiameters.join('", ') + '"' : ''}.`,
    nofit: v => `I don't have factory fitment on file for the ${v.year} ${v.make} ${v.model}. Our team can confirm it for you.`,
    notBuilt: (v, ys) => `Heads up: there's no ${v.year} ${v.make} ${v.model}. It wasn't built for that model year${ys.length ? ' (it is listed for ' + ys.join(', ') + ')' : ''}. Pick your year above and I'll show the wheels that fit.`,
    some: n => ` Here are ${n} in-stock wheels that fit. Prices are per wheel; our team confirms fitment and the installed price.`,
    bolt: ' These match the factory bolt pattern; the shop confirms offset and clearance before install.',
    none: ' I could not pull wheels for it right now. Get a quote or call us and we will find options.',
    busy: 'Sorry, I could not answer that one here. Get a quote or call us at ' + PHONE + '.',
    book: 'Sure! Add your full name and best phone number in the booking form below and tap Send. Then our team confirms the exact time by phone.',
    quote: 'Sure! Add your full name and best phone number below and tap Send. Then our team will send you a price.',
    repair: 'Our techs will check that for you. Call us at ' + PHONE + ' or book a visit and we will take care of it.',
    guide: 'Good question. Our guide below covers it step by step. If you want us to take a look, get a quote or call us at ' + PHONE + '.' },
  es: { pick: 'Elija su vehículo arriba (año, marca y modelo) y le muestro los rines que le sirven.',
    fit: (v, f) => `${v.year} ${v.make} ${v.model}: patrón de tornillos ${f.boltPattern || 'no registrado'}${f.factoryWheelDiameters && f.factoryWheelDiameters.length ? ', rines de fábrica de ' + f.factoryWheelDiameters.join('", ') + '"' : ''}.`,
    nofit: v => `No tengo la medida de fábrica del ${v.year} ${v.make} ${v.model}. Nuestro equipo se la confirma.`,
    notBuilt: (v, ys) => `Ojo: no existe el ${v.make} ${v.model} ${v.year}. No se fabricó ese año${ys.length ? ' (sí está en ' + ys.join(', ') + ')' : ''}. Elija su año arriba y le muestro los rines que le sirven.`,
    some: n => ` Aquí tiene ${n} rines en inventario que le sirven. Precio por rin; nuestro equipo confirma la medida y el precio instalado.`,
    bolt: ' Coinciden con el patrón de tornillos de fábrica; el taller confirma el offset y el espacio antes de instalar.',
    none: ' No pude cargar rines ahora mismo. Pida una cotización o llámenos y le buscamos opciones.',
    busy: 'Disculpe, no pude responder eso aquí. Pida una cotización o llámenos al ' + PHONE + '.',
    book: '¡Claro! Ponga su nombre completo y su mejor número de teléfono en el formulario de cita abajo y toque Enviar. Luego nuestro equipo le confirma la hora por teléfono.',
    quote: '¡Claro! Ponga su nombre completo y su mejor número de teléfono abajo y toque Enviar. Luego nuestro equipo le envía el precio.',
    repair: 'Nuestros técnicos se lo revisan. Llámenos al ' + PHONE + ' o reserve una cita y nosotros nos encargamos.',
    guide: 'Buena pregunta. Nuestra guía abajo lo explica paso a paso (en inglés). Si quiere que lo revisemos, pida una cotización o llámenos al ' + PHONE + '.' },
  ht: { pick: 'Chwazi machin ou anlè a (ane, mak ak modèl) epi m ap montre ou jant ki bon pou li.',
    fit: (v, f) => `${v.year} ${v.make} ${v.model}: bolt pattern ${f.boltPattern || 'pa disponib'}${f.factoryWheelDiameters && f.factoryWheelDiameters.length ? ', jant faktori ' + f.factoryWheelDiameters.join('", ') + '"' : ''}.`,
    nofit: v => `Mwen pa gen gwosè faktori pou ${v.year} ${v.make} ${v.model}. Ekip nou an ka konfime l pou ou.`,
    notBuilt: (v, ys) => `Pa gen ${v.make} ${v.model} ${v.year}. Yo pa t fè l ane sa a${ys.length ? ' (li disponib pou ' + ys.join(', ') + ')' : ''}. Chwazi ane ou anlè a epi m ap montre ou jant ki bon pou li.`,
    some: n => ` Men ${n} jant ki disponib epi ki bon pou li. Pri a se pou chak jant; ekip nou an konfime gwosè a ak pri ak enstalasyon.`,
    bolt: ' Yo gen menm bolt pattern ak faktori a; garaj la konfime offset ak espas anvan enstalasyon.',
    none: ' Mwen pa t ka jwenn jant pou li kounye a. Mande yon estimasyon oswa rele nou epi n ap jwenn opsyon pou ou.',
    from: (y, vy) => ` (Enfòmasyon sa yo se pou modèl ${y}; ekip nou an konfime ${vy} la.)`,
    busy: 'Padon, mwen pa t ka reponn kesyon sa a isit la. Mande yon estimasyon oswa rele nou nan ' + PHONE + '.',
    book: 'Avèk plezi. Mete non konplè ou ak pi bon nimewo telefòn ou nan fòm randevou ki anba a epi peze Voye. Apre sa, ekip nou an ap konfime lè a pa telefòn.',
    quote: 'Avèk plezi. Mete non konplè ou ak pi bon nimewo telefòn ou anba a epi peze Voye. Apre sa, ekip nou an ap voye pri a ba ou.',
    repair: 'Teknisyen nou yo ap tcheke sa pou ou. Rele nou nan ' + PHONE + ' oswa pran yon randevou epi n ap okipe sa.',
    guide: 'Bon kesyon. Gid ki anba a eksplike sa etap pa etap. Si ou vle nou gade l, mande yon estimasyon oswa rele nou nan ' + PHONE + '.' },
  pt: { pick: 'Escolha seu veículo acima (ano, marca e modelo) e eu mostro as rodas que servem nele.',
    fit: (v, f) => `${v.year} ${v.make} ${v.model}: furação ${f.boltPattern || 'não registrada'}${f.factoryWheelDiameters && f.factoryWheelDiameters.length ? ', rodas de fábrica de ' + f.factoryWheelDiameters.join('", ') + '"' : ''}.`,
    nofit: v => `Não tenho a medida de fábrica do ${v.year} ${v.make} ${v.model}. Nossa equipe pode confirmar para você.`,
    notBuilt: (v, ys) => `Não existe ${v.make} ${v.model} ${v.year}. Ele não foi fabricado nesse ano${ys.length ? ' (consta em ' + ys.join(', ') + ')' : ''}. Escolha seu ano acima e eu mostro as rodas que servem.`,
    some: n => ` Aqui estão ${n} rodas em estoque que servem. Preço por roda; nossa equipe confirma a medida e o preço instalado.`,
    bolt: ' Elas têm a mesma furação de fábrica; a loja confirma o offset e o espaço antes de instalar.',
    none: ' Não consegui carregar rodas para ele agora. Peça um orçamento ou ligue e encontraremos opções.',
    from: (y, vy) => ` (Dados do modelo ${y}; nossa equipe confirma o ${vy}.)`,
    busy: 'Desculpe, não consegui responder isso aqui. Peça um orçamento ou ligue para ' + PHONE + '.',
    book: 'Claro. Coloque seu nome completo e seu melhor telefone no formulário abaixo e toque em Enviar. Depois nossa equipe confirma o horário por telefone.',
    quote: 'Claro. Coloque seu nome completo e seu melhor telefone abaixo e toque em Enviar. Depois nossa equipe envia o preço.',
    repair: 'Nossos técnicos verificam isso para você. Ligue para ' + PHONE + ' ou agende uma visita e nós cuidamos do resto.',
    guide: 'Boa pergunta. Nosso guia abaixo explica passo a passo. Se quiser que a gente verifique, peça um orçamento ou ligue para ' + PHONE + '.' },
  fr: { pick: 'Choisissez votre véhicule ci-dessus (année, marque et modèle) et je vous montrerai les jantes qui lui conviennent.',
    fit: (v, f) => `${v.year} ${v.make} ${v.model} : entraxe ${f.boltPattern || 'non répertorié'}${f.factoryWheelDiameters && f.factoryWheelDiameters.length ? ', jantes d\'origine ' + f.factoryWheelDiameters.join('", ') + '"' : ''}.`,
    nofit: v => `Je n'ai pas la dimension d'origine pour ${v.year} ${v.make} ${v.model}. Notre équipe peut vous la confirmer.`,
    notBuilt: (v, ys) => `Le ${v.make} ${v.model} ${v.year} n'existe pas. Il n'a pas été fabriqué cette année-là${ys.length ? ' (il est répertorié pour ' + ys.join(', ') + ')' : ''}. Choisissez votre année ci-dessus et je vous montrerai les jantes compatibles.`,
    some: n => ` Voici ${n} jantes en stock compatibles. Prix par jante ; notre équipe confirme la compatibilité et le prix posé.`,
    bolt: ' Elles ont l\'entraxe d\'origine ; l\'atelier confirme le déport et l\'espace avant la pose.',
    none: ' Je n\'ai pas pu charger de jantes pour l\'instant. Demandez un devis ou appelez-nous et nous trouverons des options.',
    from: (y, vy) => ` (Données du modèle ${y} ; notre équipe confirme pour ${vy}.)`,
    busy: 'Désolé, je n\'ai pas pu répondre à cette question ici. Demandez un devis ou appelez-nous au ' + PHONE + '.',
    book: 'Bien sûr. Indiquez votre nom complet et votre meilleur numéro de téléphone dans le formulaire ci-dessous, puis appuyez sur Envoyer. Notre équipe confirmera ensuite l\'heure par téléphone.',
    quote: 'Bien sûr. Indiquez votre nom complet et votre meilleur numéro de téléphone ci-dessous, puis appuyez sur Envoyer. Notre équipe vous enverra ensuite un prix.',
    repair: 'Nos techniciens vérifieront cela pour vous. Appelez-nous au ' + PHONE + ' ou prenez rendez-vous et nous nous en occuperons.',
    guide: 'Bonne question. Notre guide ci-dessous l\'explique étape par étape. Si vous voulez que nous regardions, demandez un devis ou appelez-nous au ' + PHONE + '.' },
};
// Lines sent when the chat cannot answer at all
const DOWN = {
  signin: { en: 'Sorry, I could not check your sign-in. Please try again or call us at ', es: 'Disculpe, no pude verificar su sesión. Intente de nuevo o llámenos al ', ht: 'Padon, mwen pa t ka verifye koneksyon ou. Eseye ankò oswa rele nou nan ', pt: 'Desculpe, não consegui verificar seu login. Tente de novo ou ligue para ', fr: 'Désolé, je n\'ai pas pu vérifier votre connexion. Réessayez ou appelez-nous au ' },
  many: { en: 'Too many messages. Please call us at ', es: 'Demasiados mensajes. Llámenos al ', ht: 'Twòp mesaj. Tanpri rele nou nan ', pt: 'Muitas mensagens. Ligue para ', fr: 'Trop de messages. Appelez-nous au ' },
};
// Car problems and how-to-fix questions: no advice, send them to a call or a booking (Justin, Dec 17 2026).
const REPAIR_RX = /\b(fix|repair\w*|diagnos\w*|troubleshoot\w*|broke\w*|noise|noisy|squeak\w*|grind\w*|rattl\w*|clunk\w*|shak\w*|vibrat\w*|wobbl\w*|leak\w*|smoke|smell|overheat\w*|won'?t start|no start|dead battery|check engine|(warning|tpms|abs|engine|battery|brake) light|light (came|is) on|pull(s|ing)? to|replace|change my|how (do|can) i|arregl\w*|repar\w*|ruido|tiembl\w*|vibra\w*|fuga|humo|olor|no prende|no arranca|luz de|c[oó]mo (cambio|arreglo)|repare|ranje|bri|tranble|koule|lafimen|pa (vle )?demare|konsert\w*|consert\w*|barulho|vazando|vazamento|fumaca|cheiro|nao (liga|pega)|luz d[ao]|repar[ae]\w*|bruit|tremble|fuite|fumee|odeur|ne demarre pas|voyant)\b/i;
const plain = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
async function runGuided(ctx, lastText) {
  const L = G[ctx.lang] || G.en, bare = plain(lastText);   // accents off for the word checks
  if (ctx.staff && parseTireSize(lastText)) {                     // staff asked about a tire size: real options even without the AI
    const q = /\b(\d)\s*(?:tires?|gomas|llantas)\b/i.exec(lastText || '');
    await toolTireOptions({ size: lastText, qty: q ? q[1] : 4 }, ctx);
    if (ctx.tireBlock) return '';
  }
  if (/\b(book|booking|schedule|appointment|reserv\w*|cita|agendar|agendamento|randevou|rendez-vous)\b/i.test(bare)) { toolBooking({}, ctx); return L.book; }
  if (/\b(quote|estimate|cotizaci[oó]n|presupuesto|estimasyon|orcamento|devis)\b/i.test(bare)) { toolQuote({}, ctx); return L.quote; }
  if (REPAIR_RX.test(bare)) { toolContact({ options: ['call', 'book'] }, ctx); return L.repair; }   // no repair advice (Dec 17 2026)
  const wheelAsk = /\b(wheels?|rims?|rines?|jant|jantes?|rodas?|fits?|inch|pulgadas|polegadas|pouces?|pous|offset|bolt)\b|\d{2}\s*("|in\b)/i.test(bare);
  const asked = lastText && !/^my vehicle is a /i.test(lastText) && !(ctx.vehicle && wheelAsk) ? searchGuide(lastText, 2) : [];
  if (asked.length) {   // a question we have a page for: point to it (no AI needed)
    for (const g of asked) ctx.links.push({ title: g.t, url: g.u });
    toolContact({ options: ['quote', 'call'] }, ctx);
    return L.guide;
  }
  if (!ctx.vehicle) return lastText ? L.busy + ' ' + L.pick : L.pick;
  const f = await toolFitment(ctx.vehicle, ctx);
  if (f.notBuilt) return L.notBuilt(ctx.vehicle, f.nearbyYearsBuilt || []);
  const d = Number((/\b(1[4-9]|2[0-8])\s*(?:"|in\b|inch|pulgadas|polegadas|pouces?|pous)/i.exec(bare) || [])[1]) || undefined;
  const s = await toolSearch({ ...ctx.vehicle, diameter: d }, ctx);
  let text = f.found ? L.fit(ctx.vehicle, f) : L.nofit(ctx.vehicle);
  if (f.found && f.specsFromModelYear) text += L.from ? L.from(f.specsFromModelYear, ctx.vehicle.year) : L === G.es ? ` (Datos del modelo ${f.specsFromModelYear}; el equipo confirma el ${ctx.vehicle.year}.)` : ` (Specs are from the ${f.specsFromModelYear} model; our team confirms the ${ctx.vehicle.year}.)`;
  if (s.wheels && s.wheels.length) { toolShowWheels({ skus: s.wheels.slice(0, 4).map(w => w.sku) }, ctx); text += L.some(Math.min(4, s.wheels.length)) + (s.basis === 'bolt_pattern_only' ? L.bolt : ''); }
  else text += L.none;
  toolContact({ options: ['quote', 'call', 'wheels'] }, ctx);
  return text;
}

// The tire options block goes under the AI's words, built from the lookups only (never retyped by the AI).
function tireReply(ctx, words) {
  const b = ctx.tireBlock;
  const head = '**' + b.size + ', ' + b.lines.length + ' option' + (b.lines.length === 1 ? '' : 's') + ' for ' + b.qty + ' tires:**';
  return [String(words || '').trim(), head + '\n' + b.lines.join('\n'), b.foot.trim()].filter(Boolean).join('\n\n');
}

// ---------- HTTP ----------
const ORIGINS = ['https://extremetires.com', 'https://www.extremetires.com', 'https://extreme-tires-website.vercel.app', 'https://yte3rp-um.myshopify.com'];
function cors(req, res) {
  const o = String((req.headers && req.headers.origin) || '').replace(/\/+$/, '');
  res.setHeader('Vary', 'Origin');
  const ok = !o || ORIGINS.includes(o) || /^https:\/\/([a-z0-9-]+\.)+shopifypreview\.com$/i.test(o) || /^https:\/\/extreme-tires-website-[a-z0-9-]+\.vercel\.app$/i.test(o);
  if (o && ok) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Max-Age', '600'); }
  return ok;
}
function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return null; } }
  let raw = ''; for await (const ch of req) { raw += ch; if (raw.length > 20000) return null; }
  try { return JSON.parse(raw || '{}'); } catch { return null; }
}
const keyOk = (cfg, k) => !!cfg.previewKey && typeof k === 'string' && k.length === cfg.previewKey.length && require('crypto').timingSafeEqual(Buffer.from(k), Buffer.from(cfg.previewKey));

async function handler(req, res) {
  const cfg = env();
  if (!cors(req, res)) return send(res, 403, { error: 'origin' });
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method === 'GET') {
    const k = new URL(req.url || '/', 'http://x').searchParams.get('key');
    return send(res, 200, { enabled: cfg.enabled, preview: keyOk(cfg, k), signin: cfg.signin, phone: PHONE, tel: TEL, wheelsUrl: cfg.wheelsUrl });
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST, OPTIONS'); return send(res, 405, { error: 'method_not_allowed' }); }
  const body = await readBody(req);
  if (!body || typeof body !== 'object') return send(res, 400, { error: 'bad_body' });
  const ip = ipOf(req), lang = langOf(body.lang);
  let staff = false;
  if (body.staff != null) {                                                  // staff app Chatbot tab: a staff login instead of a customer sign-in
    const st = await staffSignedIn(cfg, body.staff);
    if (st === 'error') return send(res, 503, { error: 'staff_check', reply: 'Sorry, I could not check your staff sign-in. Please try again in a moment.' });
    if (!st) return send(res, 401, { error: 'staff' });
    staff = true;
  }
  if (!staff && !cfg.enabled && !keyOk(cfg, body.key)) return send(res, 403, { error: 'off' });
  if (!staff && cfg.signin && !keyOk(cfg, body.key)) {                                 // preview-key visits (staff testing) skip the sign-in
    const si = await signedIn(cfg, body.s);
    if (si === 'error') return send(res, 503, { error: 'signin_check', reply: DOWN.signin[lang] + PHONE + '.' });
    if (!si) return send(res, 401, { error: 'sign_in' });
  }
  if (limited(staff ? 'staff:' + ip : ip)) return send(res, 429, { error: 'rate_limited', reply: DOWN.many[lang] + PHONE + '.' });
  const history = (Array.isArray(body.messages) ? body.messages : []).slice(-MAX_TURNS)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role, content: clean(m.content, MAX_MSG) }));
  while (history.length && history[0].role !== 'user') history.shift();   // the widget's greeting is not sent: the AI turn list starts with the customer
  const ctx = { cfg, ip, staff, staffToken: staff ? body.staff : null, tireBlock: null, lang, vehicle: readVehicle(body.vehicle), fit: null, seen: new Map(), cards: [], actions: [], form: null, quoteSku: null, seenLinks: new Map(), links: [] };
  const last = [...history].reverse().find(m => m.role === 'user');
  if (!history.length || history[history.length - 1].role !== 'user') history.push({ role: 'user', content: ctx.vehicle ? `My vehicle is a ${ctx.vehicle.year} ${ctx.vehicle.make} ${ctx.vehicle.model}. What wheels fit it?` : 'Hi' });
  const token = cfg.apiKey || String((req.headers && req.headers['x-vercel-oidc-token']) || process.env.VERCEL_OIDC_TOKEN || '');
  let reply = '', mode = 'ai';
  if (!cfg.aiOff && (cfg.proxySecret || cfg.anthropicKey)) {
    try { reply = await runClaude(ctx, history); }
    catch (e) { console.error('chat claude failed:', e && (e.status || e.name), e && e.message ? String(e.message).slice(0, 300) : ''); reply = ''; ctx.cards = []; ctx.actions = []; ctx.links = []; ctx.form = null; }
  } else if (!cfg.aiOff && token) {
    try { reply = await runAI(ctx, history, token); }
    catch (e) { console.error('chat ai failed:', e && (e.status || e.name || e.message), e && e.detail ? String(e.detail).replace(/\s+/g, ' ') : ''); reply = ''; ctx.cards = []; ctx.actions = []; ctx.links = []; ctx.form = null; }
  }
  if (!reply && !ctx.tireBlock) { mode = 'guided'; reply = await runGuided(ctx, last ? last.content : ''); }
  if (!ctx.actions.length && ctx.cards.length) ctx.actions.push('quote', 'call');
  if (ctx.tireBlock) reply = tireReply(ctx, reply);
  if (staff) { ctx.actions = ctx.actions.filter(k => k !== 'quote'); if (ctx.form && ctx.form.type === 'quote') ctx.form = null; }   // staff: no quote form (Dec 20 2026)
  const quoteWheel = ctx.quoteSku ? ctx.seen.get(ctx.quoteSku) : (ctx.cards.length === 1 ? ctx.cards[0] : null);
  return send(res, 200, { reply, cards: ctx.cards.slice(0, CARD_MAX), links: ctx.links.slice(0, LINK_MAX), actions: ctx.actions, vehicle: ctx.vehicle, mode, form: ctx.form || null,
    quoteWheel: quoteWheel ? { sku: quoteWheel.sku, name: quoteWheel.name, size: quoteWheel.size, price: quoteWheel.price } : null });
}

module.exports = { handler, TOOLS, toolsFor, parseTireSize, pickGbb, gbbTier, toolTireOptions, boltPatterns, yearsBuilt, tireDims, rimOf, toolTireMath, toolOffsetMath, fullFit, systemPrompt, readVehicle, slimWheel, money, searchGuide, htmlText, _reset, _fetch: null, _anthropic: null, _pageFetch: null };
