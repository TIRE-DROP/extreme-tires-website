// ATD wheels for the wheel finder (owner Dec 3 2026: "atd wheels dont seem to be all in there").
// Wheel Pros wheels come live from its API; ATD wheels come from the snapshot TireDrop (the parent site) built from ATD's wheel
// sheet: lib/wheelpros/atdWheels.json, made by scripts/build-atd-wheels.py. Prices in it are TireDrop's customer prices on the
// snapshot date and there is no dealer cost in it. Stock is not live, so every ATD wheel says "Call to confirm stock".
'use strict';

const IMG_BASE = 'https://tiredroponline.com';
const LEAD_BRANDS = ['TIS', 'Gear Off Road', 'Edge Offroad', 'DTS', 'TIS Motorsports', 'Ultra Motorsports', 'Mamba Off-Road', 'Black Rock', 'Motiv Wheels', 'Edge Street', 'Platinum Wheels', 'König', 'OE Performance', 'Focal', 'Advanti Racing', 'Maxx1M'];
let data = null;
function load() {
  if (!data) { try { data = require('./atdWheels.json'); } catch { data = { items: [] }; } }
  return data;
}
function _setData(d) { data = d; } // tests

const up = s => String(s == null ? '' : s).trim().toUpperCase();
const numEq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.001;

function toItem(r, full) {
  const image = r.img ? IMG_BASE + r.img : null;
  const item = {
    sku: r.sku, type: 'wheel', brand: r.brand, name: [r.brand, r.model].filter(Boolean).join(' '),
    image, images: image ? [image] : [],
    size: { diameter: r.d, width: r.w, offset: r.off == null ? null : r.off, boltPattern: r.bolts.join('/') || null, aspectRatio: null, section: null },
    finish: r.finish || null,
    price: { display: r.price, label: 'each', map: null, msrp: null },
    stock: { status: 'call', qty: null, label: 'Call to confirm stock' },
    url: '/wheels-tires/?type=wheel&sku=' + encodeURIComponent(r.sku),
  };
  if (full) {
    item.title = [r.brand, r.model, r.d + 'X' + r.w, r.bolts.join('/'), r.finish].filter(Boolean).join(' ');
    item.upc = null; item.model = r.model || null; item.brandInfo = { code: null, name: r.brand, parent: r.brand };
    item.specs = { model: r.model, diameter: r.d, width: r.w, offset: r.off, boltPattern: r.bolts.join('/'), finish: r.finish,
      centerbore: r.hub || null, loadRating: r.load || null, material: r.mat || null, partNumber: r.mpn || null, lugs: r.lugs || null };
  }
  return item;
}

/** Filters in the proxy's own names (diameter, width, boltPattern, brand, finish, minOffset, maxOffset, q). */
function filter(f) {
  const brands = String(f.brand || '').split(',').map(up).filter(Boolean);
  const bolt = up(f.boltPattern), finish = up(f.finish), q = up(f.q);
  const has = v => v !== undefined && v !== null && v !== '';
  return load().items.filter(r => {
    if (has(f.diameter) && !numEq(r.d, f.diameter)) return false;
    if (has(f.width) && !numEq(r.w, f.width)) return false;
    if (bolt && !r.bolts.includes(bolt)) return false;
    if (brands.length && !brands.includes(up(r.brand))) return false;
    if (finish && up(r.finish) !== finish) return false;
    if (has(f.minOffset) && !(r.off != null && r.off >= Number(f.minOffset))) return false;
    if (has(f.maxOffset) && !(r.off != null && r.off <= Number(f.maxOffset))) return false;
    if (q && !up([r.brand, r.model, r.finish, r.mpn, r.sku].join(' ')).includes(q)) return false;
    return true;
  });
}

function sort(rows, sortField, sortOrder) {
  const dir = String(sortOrder || 'asc').toLowerCase() === 'desc' ? -1 : 1;
  const name = r => r.brand + ' ' + r.model;
  if (sortField === 'price') return rows.slice().sort((a, b) => (a.price - b.price) * dir || name(a).localeCompare(name(b)));
  if (sortField === 'brand') return rows.slice().sort((a, b) => name(a).localeCompare(name(b)) * dir || a.d - b.d);
  // default: a full set first, with a photo first, road wheels before trailer wheels, then by name and size
  // (truck and street styles lead; steel, trailer and classic lines follow)
  const rank = r => (r.set ? 0 : 2) + (r.img ? 0 : 1) + (r.trailer ? 4 : 0);
  const lead = r => { const i = LEAD_BRANDS.indexOf(r.brand); return i < 0 ? LEAD_BRANDS.length : i; };
  return rows.slice().sort((a, b) => rank(a) - rank(b) || lead(a) - lead(b) || name(a).localeCompare(name(b)) || a.d - b.d || a.w - b.w);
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

const bySku = sku => load().items.find(r => r.sku === sku) || null;
const isSku = sku => /^A\d{4,9}$/.test(String(sku || ''));

module.exports = { load, _setData, toItem, filter, sort, mergeFacets, plan, bySku, isSku, IMG_BASE };
