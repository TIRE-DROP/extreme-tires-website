// Year / make / model lists and model-name matching for the By vehicle search (owner Dec 7 2026: "add the vehicle check so it
// can pull up the vehicle's tire size").
//
// Wheel Pros keeps its Vehicle API (/vehicles/v1) closed for our account (403), but its PRODUCT search does accept a vehicle.
// So the pick lists come from here: a fixed list of makes, and the models from NHTSA vPIC (the free US government list).
// NHTSA and Wheel Pros spell some models differently (NHTSA "Silverado", "ES", "Model 3", "Mazda3"; Wheel Pros
// "Silverado 1500", "ES350", "3", "3"). displayModels() fixes the names a shopper picks from; candidates() lists the Wheel Pros
// spellings to try for one pick, best first. When Wheel Pros opens its Vehicle API the handlers use its own lists again.
'use strict';

// [make, first model year, last model year]
const MAKES = [
  ['Acura'], ['Alfa Romeo', 2015], ['Audi'], ['BMW'], ['Buick'], ['Cadillac'], ['Chevrolet'], ['Chrysler'], ['Dodge'], ['Fiat', 2012],
  ['Ford'], ['Genesis', 2017], ['GMC'], ['Honda'], ['Hummer', 1992, 2010], ['Hyundai'], ['Infiniti'], ['Isuzu', 1981, 2008], ['Jaguar'],
  ['Jeep'], ['Kia', 1994], ['Land Rover'], ['Lexus', 1990], ['Lincoln'], ['Lucid', 2022], ['Maserati'], ['Mazda'], ['Mercedes-Benz'],
  ['Mercury', 1981, 2011], ['MINI', 2002], ['Mitsubishi'], ['Nissan'], ['Oldsmobile', 1981, 2004], ['Plymouth', 1981, 2001], ['Polestar', 2021],
  ['Pontiac', 1981, 2010], ['Porsche'], ['Ram', 2011], ['Rivian', 2022], ['Saab', 1981, 2011], ['Saturn', 1991, 2010], ['Scion', 2004, 2016],
  ['Subaru'], ['Suzuki', 1981, 2013], ['Tesla', 2012], ['Toyota'], ['Volkswagen'], ['Volvo'],
];
function makes(year) {
  const y = Number(year);
  return MAKES.filter(([, from, to]) => !y || (y >= (from || 1981) && y <= (to || 2100))).map(m => m[0]);
}
const knownMake = make => { const k = String(make || '').toLowerCase(); const m = MAKES.find(x => x[0].toLowerCase() === k); return m ? m[0] : null; };

// ---------- names a shopper picks from ----------
const JUNK = /incomplete|chassis|cutaway|stripped|motor ?home|limousine|hearse|\bbus\b|^'|^\d{4}(HD|XD)?$|^\d{4}\/\d{4}$/i;
const DROP = { ford: ['Classic Sedan', 'Cordova Sedan', 'Malibu Sedan', 'F-550', 'F-600', 'F-650', 'F-750', 'F-59'], kia: ['Miami'], ram: ['4000', '4500', '5500'] };
// One NHTSA name -> the Wheel Pros names it stands for (trucks and vans are split by weight class)
const SPLIT = {
  chevrolet: [[/^Silverado( HD| LD)?$/i, ['Silverado 1500', 'Silverado 2500 HD', 'Silverado 3500 HD']], [/^Express$/i, ['Express 2500', 'Express 3500']]],
  gmc: [[/^Sierra( HD)?$/i, ['Sierra 1500', 'Sierra 2500 HD', 'Sierra 3500 HD']], [/^Savana$/i, ['Savana 2500', 'Savana 3500']]],
  ford: [[/^F-250$/i, ['F-250 Super Duty']], [/^F-350$/i, ['F-350 Super Duty']], [/^F-450$/i, ['F-450 Super Duty']], [/^Transit$/i, ['Transit-150', 'Transit-250', 'Transit-350']]],
  'mercedes-benz': [[/^Sprinter$/i, ['Sprinter 2500', 'Sprinter 3500']]],
  nissan: [[/^NV$/i, ['NV1500', 'NV2500', 'NV3500']]],
};
function displayModels(make, list) {
  const mk = String(make || '').toLowerCase(), drop = (DROP[mk] || []).map(s => s.toLowerCase()), out = new Map();
  for (const raw of list || []) {
    const name = String(raw == null ? '' : raw).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 40 || JUNK.test(name) || drop.includes(name.toLowerCase())) continue;
    const rule = (SPLIT[mk] || []).find(([rx]) => rx.test(name));
    for (const n of rule ? rule[1] : [name]) if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

// ---------- Wheel Pros spellings to try for one pick ----------
const LEXUS = { ES: ['350', '300h', '250', '330', '300'], GS: ['350', '300', '450h', '430', '460', '200t'], GX: ['460', '470', '550'], IS: ['300', '350', '250', '200t', '500'],
  LC: ['500', '500h'], LS: ['500', '460', '430', '500h', '600h'], LX: ['570', '600', '470'], NX: ['300', '200t', '300h', '350', '250', '350h'], RC: ['350', '300', '200t'],
  RX: ['350', '450h', '330', '400h', '350L', '300', '350h', '500h'], UX: ['200', '250h'], CT: ['200h'], SC: ['430'], HS: ['250h'], TX: ['350', '500h'], RZ: ['450e'] };
const MB = { A: ['220'], B: ['250e'], C: ['300', '350', '250', '43 AMG', '63 AMG', '230', '240', '280'], CLA: ['250', '45 AMG'], CLK: ['350', '320', '430', '500', '550'],
  CLS: ['450', '550', '400', '500'], E: ['350', '450', '300', '400', '550', '320', '500', '53 AMG'], G: ['550', '63 AMG', '500'], GL: ['450', '550', '350'],
  GLA: ['250', '45 AMG'], GLB: ['250'], GLC: ['300', '43 AMG', '350e'], GLE: ['350', '450', '400', '43 AMG', '53 AMG', '63 AMG'], GLK: ['350', '250'],
  GLS: ['450', '550', '580'], M: ['ML350', 'ML320', 'ML500', 'ML550', 'ML430'], R: ['350'], S: ['560', '550', '500', '450', '580', '430', '63 AMG'],
  SL: ['550', '500', '450', '400'], SLC: ['300', '43 AMG'], SLK: ['250', '350', '230', '320', '300'] };
const MAX_TRIES = 8;
function candidates(make, model) {
  const mk = String(make || '').toLowerCase(), name = String(model || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  let out = [name];
  if (mk === 'tesla') { const m = name.match(/^Model ([3SXY])$/i); if (m) out = [m[1].toUpperCase(), name]; }
  else if (mk === 'mazda') { const m = name.match(/^Mazda ?(\d)$/i); if (m) out = [m[1], name]; }
  else if (mk === 'lexus' && LEXUS[name.toUpperCase()]) out = LEXUS[name.toUpperCase()].map(s => name.toUpperCase() + s);
  else if (mk === 'mercedes-benz') {
    const base = name.replace(/-?\s*Class$/i, '').toUpperCase();
    if (MB[base] && (base !== name.toUpperCase() || base === 'GLC')) out = MB[base].map(s => (/^[A-Z]/.test(s) ? s : base + s)).concat(name);
  } else if (mk === 'bmw' && /^(M?\d{3}[a-z]{0,2}|M\d{3}i)$/i.test(name)) out = [name, name + ' xDrive', name + ' xDrive Gran Coupe', name + ' Gran Coupe'];
  else if (mk === 'volkswagen' && /^Golf GTI$/i.test(name)) out = ['GTI', name];
  else if (mk === 'ford') { const m = name.match(/^F-?(250|350|450)$/i); if (m) out = ['F-' + m[1] + ' Super Duty', name]; }
  else if (mk === 'chevrolet' && /^Silverado$/i.test(name)) out = ['Silverado 1500'];
  else if (mk === 'gmc' && /^Sierra$/i.test(name)) out = ['Sierra 1500'];
  const seen = new Set();
  return out.filter(n => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, MAX_TRIES);
}

// ---------- NHTSA vPIC models (cars, trucks and SUVs for one make and year) ----------
const NHTSA = 'https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeYear/make/';
const KINDS = ['car', 'truck', 'mpv'];
const DAY = 24 * 3600e3;
const memo = new Map(); // "2020|ford" -> { at, list }
async function models(year, make, fetchJson) {
  const mk = knownMake(make); if (!mk) return [];
  const key = year + '|' + mk.toLowerCase(), hit = memo.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.list;
  const got = await Promise.all(KINDS.map(k => fetchJson(NHTSA + encodeURIComponent(mk) + '/modelyear/' + encodeURIComponent(year) + '/vehicletype/' + k + '?format=json')
    .then(j => ((j && j.Results) || []).map(r => r && r.Model_Name)).catch(() => null)));
  if (got.every(g => g === null)) { const e = new Error('upstream'); e.code = 'upstream'; e.status = 503; throw e; }
  const list = displayModels(mk, [].concat(...got.filter(Boolean)));
  if (list.length) { memo.set(key, { at: Date.now(), list }); if (memo.size > 3000) memo.delete(memo.keys().next().value); }
  return list;
}
const _reset = () => memo.clear();

module.exports = { MAKES, makes, knownMake, displayModels, candidates, models, MAX_TRIES, _reset };
