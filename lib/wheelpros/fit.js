// GET /api/wheelpros/fit/?year&make&model&diameter&width&offset&boltPattern
// Is a wheel of this size on Wheel Pros' fitment list for the vehicle, at stock height or only with a lift?
//
// Their Vehicle API is closed for this account, but the wheel search takes a vehicle and answers from the same fitment tables
// (checked live Dec 25 2026):
// - Some vehicles have one entry for every trim: the lifted search works with no trim, and the lists are exact.
// - The rest need a trim name Wheel Pros knows (400 otherwise). There is no list of those names, so the common ones are tried.
// - With no trim, such a vehicle answers for all of its versions mixed together, lifted ones included. That proves
//   "listed for no version" at once, or only "listed for some version".
// The wheel is matched by size, not part number, so ATD wheels are covered too and out-of-stock listings count.
'use strict';
const C = require('./core');
const H = require('./handlers');
const { RX } = C;

// Everyday trims first. Raptor, TRX, Type R and the like are left out on purpose: their fitment says nothing about the others.
const TRIMS = {
  toyota: 'LE SE XLE SR5 SR Limited Platinum Base L XSE TRD_Sport TRD_Off-Road Adventure',
  honda: 'EX LX Sport Touring EX-L Base Elite RTL',
  nissan: 'SV S SL SR Platinum LE',
  ford: 'XLT Lariat XL Base SE GT Platinum King_Ranch Limited SEL Titanium Big_Bend',
  chevrolet: 'LT LS LTZ WT SS Custom_Trail_Boss LT_Trail_Boss Base Premier RST High_Country',
  gmc: 'SLE SLT Base Elevation Denali AT4 WT',
  ram: 'Big_Horn Laramie Tradesman SLT Limited Sport Longhorn',
  dodge: 'SXT GT R/T SE Base R/T_Scat_Pack SLT Limited',
  jeep: 'Sport Rubicon Overland Limited Laredo Latitude Sahara Summit Mojave',
  tesla: 'Long_Range Base Performance Standard_Range Standard_Range_Plus',
  bmw: 'Base xDrive40i sDrive40i xDrive30i sDrive30i Sedan',
  cadillac: 'Luxury Premium_Luxury Base Platinum Sport',
};
const COMMON = 'Base LT LE SE S Sport Limited Premium Luxury SEL EX LX Touring Sedan';
const trimsFor = make => (TRIMS[String(make).toLowerCase()] || COMMON).split(' ').map(t => t.replace(/_/g, ' '));

const DAY = 24 * 3600e3, WAVE = 7, KEEP = 4;
const TRIM_MEMO = new Map(); // "year|make|model" -> { at, trims } of a vehicle that needs a trim
const _resetFit = () => TRIM_MEMO.clear();

async function ask(cfg, v, trim, lifted, spec, deadline) { // -> how many wheels are listed, or null when Wheel Pros refuses the vehicle or trim
  const query = { ...H.vehQuery(cfg, v.year, v.make, v.model), availabilityType: 'ALL', vehicleSubModel: trim || undefined, includeLifted: lifted ? 'true' : undefined, ...spec, page: 1, pageSize: 1 };
  try { return H.totalOf(await C.upstream(cfg, '/products/v1/search/wheel', { query, quiet: 400 }, deadline)); }
  catch (e) { if (e.code === 'upstream' && e.status === 400) return null; throw e; }
}

// Stock-height count for each trim Wheel Pros knows: { XLT: 38, Lariat: 38 }. The names are searched once a day per vehicle.
async function byTrim(cfg, v, spec, deadline) {
  const key = [v.year, v.make, v.model].join('|').toLowerCase(), hit = TRIM_MEMO.get(key), known = hit && Date.now() - hit.at < DAY ? hit.trims : null;
  const names = known || trimsFor(v.make), out = {};
  for (let i = 0; i < names.length && (known || Object.keys(out).length < 2); i += WAVE) {
    const wave = names.slice(i, i + WAVE), got = await Promise.all(wave.map(t => ask(cfg, v, t, false, spec, deadline)));
    wave.forEach((t, k) => { if (got[k] !== null && Object.keys(out).length < KEEP) out[t] = got[k]; });
  }
  if (!known) { TRIM_MEMO.set(key, { at: Date.now(), trims: Object.keys(out) }); if (TRIM_MEMO.size > 1000) TRIM_MEMO.delete(TRIM_MEMO.keys().next().value); }
  return out;
}

// listed: 'stock' at stock height for every version checked | 'some' at stock height for some versions | 'lift' only with a lift |
//         'any' for some version, height not known | 'no' not on the list | null Wheel Pros has no data for this vehicle
const fit = H.endpoint({ year: RX.year, make: RX.text, model: RX.text, diameter: RX.num, width: RX.num, offset: RX.num, boltPattern: RX.bolt }, async (p, cfg, mock, deadline) => {
  for (const k of ['year', 'make', 'model', 'diameter', 'width', 'offset', 'boltPattern']) if (!p[k]) return { __status: 400, error: 'missing_param', param: k };
  const vehicle = { year: Number(p.year), make: p.make, model: p.model };
  if (mock) return { vehicle, source: 'Wheel Pros', listed: 'stock', trims: ['XLT', 'Lariat'], on: ['XLT', 'Lariat'] };
  const off = Number(p.offset), spec = { diameter: Number(p.diameter).toFixed(1), width: Number(p.width).toFixed(2), boltPattern: p.boltPattern.toUpperCase(),
    minOffset: String(off - 1), maxOffset: String(off + 1) }; // 1 mm either way is the same fit
  try {
    const v = { year: p.year, make: p.make, model: await H.resolveModel(cfg, 'wheel', p.year, p.make, p.model, deadline) };
    const out = (listed, trims = [], on = []) => ({ vehicle, source: 'Wheel Pros', listed, trims, on });
    const [all, lifted] = await Promise.all([ask(cfg, v, '', false, spec, deadline), ask(cfg, v, '', true, spec, deadline)]);
    if (all === null) return out(null);
    if (lifted !== null) return out(all ? 'stock' : lifted ? 'lift' : 'no'); // one entry for every trim
    if (!all) return out('no');
    const stock = await byTrim(cfg, v, spec, deadline), trims = Object.keys(stock), on = trims.filter(t => stock[t]);
    // One known trim is not enough to speak for the others.
    if (on.length) return out(on.length === trims.length && on.length > 1 ? 'stock' : 'some', trims, on);
    const lift = await Promise.all(trims.map(t => ask(cfg, v, t, true, spec, deadline)));
    return out(trims.length > 1 && lift.some(Boolean) ? 'lift' : 'any', trims);
  } catch (e) {
    if (e.code === 'timeout' || e.code === 'upstream') return { vehicle, source: 'Wheel Pros', listed: null, trims: [], on: [], busy: true };
    throw e;
  }
});

module.exports = { fit, trimsFor, _resetFit };
