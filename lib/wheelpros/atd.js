// ATD wheels for the wheel finder, the product view and the staff app's Website catalog.
// Dec 25 2026 (owner: "use our rim rule pricing"): live list. Edge function atd-wheels-sync (ops repo, db/797) reads ATD's live account every
// hour; web_atd_wheels() hands out the rims in stock with the customer price already worked out (the higher of MAP and cost + $60 / $80 / $110 /
// $150 by rim size). Dealer cost, MAP and counts never reach this code.
// atdWheels.json is the old Nov 9 2026 price sheet. Its prices and stock are never shown. It is used for two things only: photos ATD does not
// send, and knowing how many old ATD rows sit in the parent site's catalog counts (handlers.js takes them out).
'use strict';
const C = require('./core');

const IMG_BASE = 'https://tiredroponline.com';
const LEAD_BRANDS = ['TIS', 'Gear Off Road', 'Edge Offroad', 'DTS', 'TIS Motorsports', 'Ultra Motorsports', 'Mamba Off-Road', 'Black Rock', 'Motiv Wheels', 'Edge Street', 'Platinum Wheels', 'König', 'OE Performance', 'Focal', 'Advanti Racing', 'Maxxim'];
const up = s => String(s == null ? '' : s).trim().toUpperCase();
const numEq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.001;

// ---------- the old sheet ----------
let sheet = null;
function old() {
  if (!sheet) { try { sheet = (require('./atdWheels.json').items || []).map(r => (r.brand === 'Maxx1M' ? { ...r, brand: 'Maxxim' } : r)); } catch { sheet = []; } }
  return sheet;
}

// ---------- the live list ----------
const BASE = () => (process.env.ATD_WHEELS_URL || 'https://qaxxwpojwpqkwqlpzrck.supabase.co').replace(/\/+$/, '');
const KEY = () => process.env.MARKET_PRICES_KEY || 'sb_publishable_FmKqxzm9LfbndajCDVpHNA_NLlXbLiP'; // publishable (browser-safe) key
const FRESH_MS = 600e3, KEEP_MS = 3 * 3600e3; // asked again after 10 minutes; when the database does not answer, the last list is used for up to 3 hours
let fixed = null, memo = { at: 0, tried: 0, rows: [] }, going = null;
function _setData(d) { fixed = d ? (d.items || []).map(shape) : null; memo = { at: 0, tried: 0, rows: [] }; going = null; } // tests
let ask = async (body) => {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(BASE() + '/rest/v1/rpc/web_atd_wheels', { method: 'POST', signal: ctl.signal, headers: { apikey: KEY(), 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('status ' + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.items)) throw new Error('shape');
    return j.items;
  } finally { clearTimeout(t); }
};
function _setAsk(fn) { ask = fn; memo = { at: 0, tried: 0, rows: [] }; going = null; } // tests

// ATD's photo names end in the view; the angled view leads, close-ups go last
const VIEWS = ['angle', 'alt', 'quarterview', 'face', 'vary', 'side', 'sideview', 'tilt', 'bottom', 'sidewall', 'tread'];
const viewRank = u => { const i = VIEWS.indexOf(((/_([a-z]+)\.\w+$/i.exec(u) || [])[1] || '').toLowerCase()); return i < 0 ? 4 : i; };
const modelKey = r => up(r.brand) + '|' + up(r.model);
function shape(r) {
  const n = v => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));
  return { ...r, d: n(r.d), w: n(r.w), off: n(r.off), price: n(r.price), bolts: Array.isArray(r.bolts) ? r.bolts : [], imgs: Array.isArray(r.imgs) ? [...new Set(r.imgs)].sort((a, b) => viewRank(a) - viewRank(b)) : r.img ? [IMG_BASE + r.img] : [],
    st: r.st || 'none', set: r.st === 'near' || r.st === 'ship' };
}
// ATD sends no photo for about 2 in 3 rims: the old sheet's photo of the same rim, then any photo of the same brand and model (the model code has the finish in it).
let sheetPhotos = null;
function withPhotos(rows) {
  if (!sheetPhotos) { sheetPhotos = { sku: new Map(), model: new Map() };
    for (const r of old()) if (r.img) { sheetPhotos.sku.set(r.sku, IMG_BASE + r.img); if (!sheetPhotos.model.has(modelKey(r))) sheetPhotos.model.set(modelKey(r), IMG_BASE + r.img); } }
  const byModel = new Map();
  for (const r of rows) if (r.imgs.length && !byModel.has(modelKey(r))) byModel.set(modelKey(r), r.imgs);
  for (const r of rows) if (!r.imgs.length) {
    const one = sheetPhotos.sku.get(r.sku); r.imgs = one ? [one] : byModel.get(modelKey(r)) || (sheetPhotos.model.has(modelKey(r)) ? [sheetPhotos.model.get(modelKey(r))] : []);
  }
  return rows;
}
/** Every ATD rim in stock. Never throws: no answer and nothing recent = an empty list (the Wheel Pros wheels still show). */
async function live() {
  if (fixed) return fixed;
  const now = Date.now();
  if (now - memo.at < FRESH_MS || now - memo.tried < 30e3) return now - memo.at < KEEP_MS ? memo.rows : [];
  if (!going) going = ask({}).then(items => { memo = { at: Date.now(), tried: Date.now(), rows: withPhotos(items.filter(r => r && isSku(r.sku)).map(shape)) }; })
    .catch(e => { memo.tried = Date.now(); console.error('atd wheels: ' + String(e && e.message).slice(0, 80)); }).finally(() => { going = null; });
  await going;
  return Date.now() - memo.at < KEEP_MS ? memo.rows : [];
}
/** One rim, in stock or not; null when ATD does not list it. */
async function bySku(sku) {
  const hit = (await live()).find(r => r.sku === sku);
  if (hit || fixed) return hit || null;
  try { const r = (await ask({ p_sku: sku }))[0]; return r && r.sku === sku ? withPhotos([shape(r)])[0] : null; } catch { return null; }
}
const isSku = sku => /^A\d{4,9}$/.test(String(sku || ''));

// Status stays "call": there is no online card payment for a rim (a paid rim is not ordered from ATD by itself), so the page offers call / quote.
const STOCK = { near: 'Ready in 1-2 days', ship: 'Ships in 3-5 days' };
function toItem(r, full) {
  const bolt = r.bolts.join('/') || null;
  const item = {
    sku: r.sku, type: 'wheel', brand: r.brand, name: [r.brand, r.model].filter(Boolean).join(' '),
    image: r.imgs[0] || null, images: r.imgs.slice(0, 4),
    size: { diameter: r.d, width: r.w, offset: r.off, boltPattern: bolt, aspectRatio: null, section: null },
    finish: r.finish || null,
    price: { display: r.price, label: r.price != null ? C.WHEEL_LABEL : 'Call for price', map: null, msrp: null },
    stock: { status: 'call', qty: null, label: STOCK[r.st] || 'Call to confirm stock' },
    url: '/wheels-tires/?type=wheel&sku=' + encodeURIComponent(r.sku),
  };
  if (r.hub) item.centerbore = r.hub; // the "Fits" badge on the wheel list needs it (site/fit/et-fit.js listFit)
  if (r.trailer) item.trailer = true; // never "Fits" a car or truck
  if (full) {
    item.title = [r.brand, r.model, r.d && r.w ? r.d + 'X' + r.w : '', bolt, r.finish].filter(Boolean).join(' ');
    item.upc = r.upc || null; item.model = r.model || null; item.brandInfo = { code: null, name: r.brand, parent: r.brand };
    item.specs = { model: r.model, diameter: r.d, width: r.w, offset: r.off, boltPattern: bolt, finish: r.finish,
      centerbore: r.hub || null, loadRating: r.load || null, material: r.mat || null, partNumber: r.mpn || null, lugs: r.lugs || null };
  }
  return item;
}

// The eight finish groups of the parent site's catalog filter. The first color named wins ("Satin Bronze w/ Black Ring" = bronze).
const COLORS = [['black', /black|blk/], ['chrome', /chrome/], ['silver', /silver/], ['gunmetal', /gun ?metal|anthracite|gr[ae]y|graphite|titanium|carbon/], ['bronze', /bronze|gold|copper/], ['white', /white|opal/]];
function family(finish) {
  const f = String(finish || '').toLowerCase(); let best = null, at = Infinity;
  for (const [k, rx] of COLORS) { const i = f.search(rx); if (i >= 0 && i < at) { at = i; best = k; } }
  return best || (/machin|mill|polish/.test(f) ? 'machined' : 'other');
}
const FAMILY = ['black', 'machined', 'chrome', 'silver', 'gunmetal', 'bronze', 'white', 'other'];

/** Filters in the proxy's own names (diameter, width, boltPattern, brand, finish, minOffset, maxOffset, minPrice, maxPrice, q). Lists use commas. */
function filter(rows, f) {
  const has = v => v !== undefined && v !== null && v !== '', list = v => (has(v) ? String(v).split(',').map(up).filter(Boolean) : []);
  const brands = list(f.brand).map(b => (b === 'MAXX1M' ? 'MAXXIM' : b)), // the sheet's spelling, in older links
    bolts = list(f.boltPattern), dias = list(f.diameter), widths = list(f.width), fin = has(f.finish) ? up(f.finish) : '', q = up(f.q);
  const fams = fin && list(f.finish).every(x => FAMILY.includes(x.toLowerCase())) ? list(f.finish).map(x => x.toLowerCase()) : null;
  return rows.filter(r => {
    if (dias.length && !dias.some(x => numEq(r.d, x))) return false;
    if (widths.length && !widths.some(x => numEq(r.w, x))) return false;
    if (bolts.length && !bolts.some(b => r.bolts.includes(b))) return false;
    if (brands.length && !brands.includes(up(r.brand))) return false;
    if (fams ? !fams.includes(family(r.finish)) : fin && up(r.finish) !== fin) return false;
    if (has(f.minOffset) && !(r.off != null && r.off >= Number(f.minOffset))) return false;
    if (has(f.maxOffset) && !(r.off != null && r.off <= Number(f.maxOffset))) return false;
    if (has(f.minPrice) && !(r.price != null && r.price >= Number(f.minPrice))) return false;
    if (has(f.maxPrice) && !(r.price != null && r.price < Number(f.maxPrice) + 1)) return false;
    if (q && !up([r.brand, r.model, r.finish, r.mpn, r.sku].join(' ')).includes(q)) return false;
    return true;
  });
}

function sort(rows, sortField, sortOrder) {
  const dir = String(sortOrder || 'asc').toLowerCase() === 'desc' ? -1 : 1;
  const name = r => r.brand + ' ' + r.model;
  // a full set first, with a photo first, road wheels before steel and trailer wheels, then by name and size
  // (truck and street styles lead; classic lines follow)
  const rank = r => (r.set ? 0 : 2) + (r.imgs.length ? 0 : 1) + (r.trailer || r.steel ? 4 : 0);
  const lead = r => { const i = LEAD_BRANDS.indexOf(r.brand); return i < 0 ? LEAD_BRANDS.length : i; };
  const best = (a, b) => rank(a) - rank(b) || lead(a) - lead(b) || name(a).localeCompare(name(b)) || a.d - b.d || a.w - b.w;
  if (sortField === 'price') return rows.slice().sort((a, b) => ((a.price ?? 1e9) - (b.price ?? 1e9)) * dir || name(a).localeCompare(name(b)));
  if (sortField === 'brand') return rows.slice().sort((a, b) => a.brand.localeCompare(b.brand) * dir || best(a, b));
  if (sortField === 'diameter') return rows.slice().sort((a, b) => a.d - b.d || best(a, b));
  // one rim of every design first, then a second of each: the finder shows one card per design, so a page brings new designs, not 12 sizes of one
  const turn = new Map(), seen = new Map(), list = rows.slice().sort(best);
  for (const r of list) { const k = rank(r) + '|' + modelKey(r), n = seen.get(k) || 0; seen.set(k, n + 1); turn.set(r, n); }
  return list.sort((a, b) => rank(a) - rank(b) || turn.get(a) - turn.get(b) || best(a, b));
}

/** Adds these wheels' counts to the Wheel Pros facets (same value spelling: sizes as numbers, finish and bolt in capitals). */
function mergeFacets(facets, rows) {
  const out = { brand: [], diameter: [], width: [], finish: [], boltPattern: [], ...(facets || {}) };
  const add = (key, value, same) => {
    if (value == null || value === '') return;
    const list = out[key] = (out[key] || []).slice();
    const i = list.findIndex(b => same(b.value, value));
    if (i >= 0) list[i] = { value: list[i].value, count: (Number(list[i].count) || 0) + 1 };
    else list.push({ value: String(value), count: 1 });
  };
  const text = (a, b) => up(a) === up(b), num = (a, b) => numEq(parseFloat(a), parseFloat(b));
  for (const r of rows) {
    add('brand', r.brand, text); add('diameter', r.d, num); add('width', r.w, num); add('finish', up(r.finish), text);
    for (const b of r.bolts) add('boltPattern', b, text);
  }
  for (const k of Object.keys(out)) if (Array.isArray(out[k])) out[k] = out[k].slice().sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 40);
  return out;
}

/**
 * The parent catalog's filter counts with the old ATD rows taken out and the live ones put in. Each filter's counts ignore that filter's own
 * ticks (that is how the catalog counts), so the shopper can add a second brand or size.
 */
const BANDS = [['b1', undefined, 199], ['b2', 200, 299], ['b3', 300, 399], ['b4', 400, 599], ['b5', 600, undefined]]; // per wheel; the page shows them as a set of 4
function swapFacets(facets, f, oldRows, liveRows) {
  const keys = { brand: ['brand', r => [r.brand]], diameter: ['diameter', r => [r.d]], width: ['width', r => [r.w]], boltPattern: ['boltPattern', r => r.bolts], finish: ['finish', r => [family(r.finish)]] };
  const out = { ...facets };
  for (const [k, [param, of]] of Object.entries(keys)) {
    const rest = { ...f }; delete rest[param];
    const m = new Map((facets[k] || []).map(b => [up(b.value), { ...b }]));
    const add = (rows, n) => { for (const r of rows) for (const v of of(r)) { if (v == null) continue; const id = up(v);
      const b = m.get(id) || (n > 0 && { value: k === 'finish' ? v.charAt(0).toUpperCase() + v.slice(1) : v, count: 0 }); if (b) { b.count += n; m.set(id, b); } } };
    add(filter(oldRows, rest), -1); add(filter(liveRows, rest), 1);
    const list = [...m.values()].map(b => ({ ...b, count: Math.max(0, b.count) })).filter(b => b.count > 0 || k === 'finish');
    if (k === 'brand') list.sort((a, b) => String(a.value).localeCompare(String(b.value)));
    else if (k === 'boltPattern') list.sort((a, b) => b.count - a.count);
    else if (k !== 'finish') list.sort((a, b) => a.value - b.value);
    out[k] = list;
  }
  if (Array.isArray(facets.priceBand)) {
    const n = (rows, lo, hi) => filter(rows, { ...f, minPrice: lo, maxPrice: hi }).length;
    out.priceBand = facets.priceBand.map(b => { const x = BANDS.find(y => y[0] === b.value); return x ? { ...b, count: Math.max(0, b.count - n(oldRows, x[1], x[2]) + n(liveRows, x[1], x[2])) } : b; });
  }
  return out;
}

/**
 * Where one page of a mixed list comes from. Half of each page is ATD and half Wheel Pros while ATD wheels last; after that
 * the pages are Wheel Pros only. The mixed stretch is an even number of pages so the Wheel Pros pages that follow line up
 * with its own paging (two half pages = one full page).
 * Returns { wp: { page, pageSize } | null, atd: { from, to } | null }.
 */
function plan(page, pageSize, atdTotal) {
  if (!atdTotal || pageSize % 2) return { wp: { page, pageSize }, atd: null };
  const h = pageSize / 2;
  let mixed = Math.ceil(atdTotal / h); if (mixed % 2) mixed += 1;
  if (page <= mixed) return { wp: { page, pageSize: h }, atd: { from: (page - 1) * h, to: page * h } };
  return { wp: { page: page - mixed / 2, pageSize }, atd: null };
}

/**
 * How many ATD rims are among the first n places of the mixed catalog list (a ATD rims, c catalog wheels).
 *   mode 'turns'  one ATD, one catalog, while both last
 *   mode 'first'  every ATD rim, then the catalog (price order: catalog wheels say "Call for price")
 *   blocks        [{ a, c }] in list order, for a diameter or brand order: each block's ATD rims, then its catalog wheels
 */
function atdBefore(n, a, c, mode, blocks) {
  if (blocks) { let seen = 0; for (const b of blocks) { if (n <= 0) break; seen += Math.min(b.a, n); n -= b.a + b.c; } return seen; }
  if (mode === 'first') return Math.min(a, n);
  return Math.min(a, Math.max(Math.ceil(n / 2), n - c));
}

module.exports = { live, old, bySku, _setData, _setAsk, toItem, family, filter, sort, mergeFacets, swapFacets, plan, atdBefore, isSku };
