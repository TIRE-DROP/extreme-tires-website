// Year / make / model lists and model-name matching for the By vehicle search (owner Dec 7 2026: "add the vehicle check so it
// can pull up the vehicle's tire size").
//
// Wheel Pros keeps its Vehicle API (/vehicles/v1) closed for our account (403), but its PRODUCT search does accept a vehicle.
// So the pick lists come from here: a fixed list of makes, and the models from NHTSA vPIC (the free US government list).
// NHTSA and Wheel Pros spell some models differently (NHTSA "Silverado", "ES", "Model 3", "Mazda3"; Wheel Pros
// "Silverado 1500", "ES350", "3", "3"). displayModels() fixes the names a shopper picks from; candidates() lists the Wheel Pros
// spellings to try for one pick, best first. When Wheel Pros opens its Vehicle API the handlers use its own lists again.
'use strict';
const DAY = 24 * 3600e3;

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
const DROP = { ford: ['Classic Sedan', 'Cordova Sedan', 'Malibu Sedan', 'F-550', 'F-600', 'F-650', 'F-750', 'F-59', 'F-590', 'F-700', 'F-800', 'F-Super Duty', 'B-750', 'E-550', 'Recreational Vehicle'],
  kia: ['Miami'], ram: ['4000', '4500', '5500'],
  // NHTSA files heavy trucks under these makes (Dec 17 2026 check): not cars we fit
  mini: ['FL', 'KW', 'Mack', 'Pete'], isuzu: ['H-Series', 'NPR', 'NQR/NRR', 'T6F', 'T7F', 'T8F', 'NPR/NPR-HD', 'FRR', 'NQR', 'NRR', 'F6', 'F7', 'FSR', 'FTR/FVR', 'FTR/FVR/EVR'],
  hyundai: ['Xcient'], tesla: ['Semi'], rivian: ['EDV', 'RCV'], buick: ['Coachbuilder', 'Allure'], fiat: ['Ducato', 'Freemont'], nissan: ['X-Trail', 'Micra'],
  pontiac: ['Matiz', 'Wave', 'Pursuit', 'Firefly'],
  gmc: ['Cruise Origin AV', 'P Truck Forward', 'Hi-Cube', 'Magna Van', 'Value Van', 'R Conventional', 'V Conventional', 'Electric Vehicle'],
  chevrolet: ['3 ton', 'GMT-400', 'Hi-Cube', 'P - Series', 'B7', 'C5', 'C6', 'C7', 'P6S', 'S6', 'S7', 'R Conventional', 'V Conventional', 'U100', 'Onix', 'Orlando', 'Matiz', 'Optra', 'Kalos', 'Epica'],
  volvo: ['Cab Behind Engine', 'Cab Over Engine HT', 'Cab Over Engine LT', 'F6 w/F7 Cab', 'F12 w/F7 Cab', 'FM10', 'VAH', 'VHD', 'VNL', 'VNM', 'VNR', 'VNX', 'VS', 'VT', 'NE42', 'NE64', 'NR64'] };
// Truck model codes (Dec 17 2026 sweep of every make and year): Ford "LTS9000", GMC and Volvo "WHEB", Mercedes "L1113", Mitsubishi Fuso "FE639"
const DROP_RX = { ford: /^[A-Z]{1,4}\d{3,4}$/, gmc: /^[A-Z]{2,5}$/, volvo: /^[A-Z]{2,5}$/, 'mercedes-benz': /^LP?S?\d{4}$/, mitsubishi: /^F[EGHKM][A-Z]?\d[\dA-Z]*$/ };
// One NHTSA name -> the Wheel Pros names it stands for (trucks and vans are split by weight class)
const SPLIT = {
  chevrolet: [[/^Silverado( HD| LD)?$/i, ['Silverado 1500', 'Silverado 2500 HD', 'Silverado 3500 HD']], [/^Express$/i, ['Express 2500', 'Express 3500']]],
  gmc: [[/^Sierra( HD)?$/i, ['Sierra 1500', 'Sierra 2500 HD', 'Sierra 3500 HD']], [/^Savana$/i, ['Savana 2500', 'Savana 3500']]],
  ford: [[/^F-250$/i, ['F-250 Super Duty']], [/^F-350$/i, ['F-350 Super Duty']], [/^F-450$/i, ['F-450 Super Duty']], [/^Transit$/i, ['Transit-150', 'Transit-250', 'Transit-350']]],
  'mercedes-benz': [[/^Sprinter$/i, ['Sprinter 2500', 'Sprinter 3500']]],
  nissan: [[/^NV$/i, ['NV1500', 'NV2500', 'NV3500']]],
};
function displayModels(make, list) {
  const mk = String(make || '').toLowerCase(), drop = (DROP[mk] || []).map(s => s.toLowerCase()), rx = DROP_RX[mk], out = new Map();
  for (const raw of list || []) {
    const name = String(raw == null ? '' : raw).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    // "1500" is a number of a heavy truck everywhere but at Ram, where it is the truck itself (Dec 26 2026: Ram 1500, 2500 and 3500 were missing)
    if (!name || name.length > 40 || (JUNK.test(name) && !(mk === 'ram' && /^[123]500$/.test(name))) || drop.includes(name.toLowerCase()) || (rx && rx.test(name))) continue;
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

// ---------- the Wheel-Size.com name for one pick ----------
// Wheel-Size files cars by series and puts the engine in the trim: NHTSA "328i" is Wheel-Size "3 Series" (trim 328i). Dec 17 2026:
// a 2016 BMW 328i got "no factory fitment". These are the names its own matching misses (from a sweep of every make, model and
// year on the pick lists against its model lists); everything else goes through unchanged. wsResolve() below then picks the
// Wheel-Size model by name AND year.
function wheelSizeName(make, model, year) {
  const mk = String(make || '').toLowerCase(), name = String(model || '').replace(/,.*$/, '').replace(/\s+/g, ' ').trim(), y = Number(year) || 0;
  const to = (md, m2) => ({ make: m2 || make, model: md });
  let m;
  if (mk === 'bmw') {
    if ((m = /^M?([1-8])\d{2}[a-z]*\b/i.exec(name))) return to(m[1] + ' Series');            // 328i, 750Li, M340i, 330e
    if ((m = /^ActiveHybrid ([357])$/i.exec(name))) return to(m[1] + ' Series');
    if ((m = /^(?:Alpina )?B([3-8])\b/i.exec(name))) return to(m[1] + ' Series');
  }
  if (mk === 'mercedes-benz') {
    if (/^ML-Class$/i.test(name)) return to('M-Class');
    if ((m = /^(EQ[A-Z])-Class( SUV)?(?: Sedan)?$/i.exec(name))) return to(m[1].toUpperCase() + (m[2] ? ' SUV' : ''));
    if (/^e?Sprinter( \d{4})?$/i.test(name)) return to('Sprinter');
    if (/^SL(-Class)?$/i.test(name) && y >= 2021) return to('SL-Class AMG');                     // the 2022+ SL is sold as an AMG
    if ((m = /^(A|B|C|E|G|S|CL|CLA|CLE|CLK|CLS|GL|GLA|GLB|GLC|GLE|GLK|GLS|M|ML|R|SL|SLC|SLK)(?:\s?-?\s?(?:\d{2,3}[a-z]*(?: .+)?|AMG.*))?$/i.exec(name)))
      return to((m[1].toUpperCase() === 'ML' ? 'M' : m[1].toUpperCase()) + '-Class');
  }
  // names as the shop's work orders spell them (vehicles on a customer's account, Dec 26 2026): "TESLA Y", "LEXUS RX350"
  if (mk === 'tesla' && (m = /^(?:Model ?)?([3SXY])$/i.exec(name))) return to('Model ' + m[1].toUpperCase());
  if (mk === 'lexus' && (m = /^(CT|ES|GS|GX|HS|IS|LC|LS|LX|NX|RC|RX|RZ|SC|TX|UX) ?\d{3}[a-z]*$/i.exec(name))) return to(m[1].toUpperCase());
  if (mk === 'infiniti' && (m = /^([GMI]|EX|FX)\d{2}[a-z]*$/i.exec(name))) return to(m[1].toUpperCase());
  if (mk === 'porsche' && /^(Boxster|Cayman)/i.test(name)) return to('718');
  if (mk === 'ford') {
    if ((m = /^E-?(150|250|350|450)$/i.exec(name))) return to('E-' + m[1] + ' Econoline');
    if (/^ZX2$/i.test(name)) return to('Escort ZX2');
  }
  if (mk === 'chrysler') {
    if (/^Town and Country$/i.test(name)) return to('Town & Country');
    if (/^Grand Caravan$/i.test(name)) return to('Voyager');                                   // the 2021+ Canadian name
    if (/^300C$/i.test(name) && y && y < 2011) return to('300');
  }
  if (mk === 'dodge') {
    if (/^Ram$/i.test(name) && y >= 2011) return to('1500', 'Ram');
    if (/^Ram Wagon$/i.test(name)) return to('Ram Van');
    if (/^Caravan\/Grand Caravan$/i.test(name)) return to('Grand Caravan');
  }
  if (mk === 'ram' && /^Cargo Van$/i.test(name)) return to('C/V');
  if (mk === 'nissan') { if (/^Nissan Z$/i.test(name)) return to('Z'); if ((m = /^(.+) (MPV|Hatchback)$/i.exec(name))) return to(m[1]); }
  if (mk === 'toyota') {
    if ((m = /^Scion (.+)$/i.exec(name))) return to(m[1], 'Scion');
    if ((m = /^(?:Camry|Corolla) (Solara|Matrix)$/i.exec(name))) return to(m[1]);
    if (/^MR2$/i.test(name) && y >= 1999) return to('MR2 Spyder');
    if (/^Prius Prime$/i.test(name) && y >= 2025) return to('Prius Plug-in');
    if (/^RAV4 Prime$/i.test(name) && y >= 2025) return to('RAV4');
  }
  if (mk === 'saturn') {
    if (/^S[CLW][123]?$/i.test(name)) return to('S-Series');
    if (/^L[SW]?[123]?(00)?$/i.test(name)) return to('L-Series');
  }
  if (mk === 'oldsmobile') { if (/^Eighty[ -]?Eight/i.test(name)) return to('88'); if (/^Ninety[ -]?Eight/i.test(name)) return to('98'); }
  if (mk === 'jaguar') { if (/^(Vanden Plas|XJ(R|6|8|12))$/i.test(name)) return to('XJ'); if (/^XK(8|R)$/i.test(name)) return to('XK'); }
  if (mk === 'chevrolet') {
    if (/^Silverado LTD$/i.test(name)) return to('Silverado 1500 Limited');
    if (/^Geo Prizm$/i.test(name)) return to('Prizm');
    if (/^Suburban$/i.test(name) && y && y <= 1991) return to('R1500 Suburban');
    if (/^Suburban HD$/i.test(name)) return to('Suburban');
    if (/^S-?10 Blazer$/i.test(name) && y >= 1995) return to('Blazer');
  }
  if (mk === 'gmc') { if (/^Sierra Limited$/i.test(name)) return to('Sierra 1500 Limited'); if (/^S15 Pickup$/i.test(name)) return to('Sonoma');
    if (/^S15 Utility$/i.test(name)) return to('Jimmy'); if (/^Hummer EV (Pickup|SUV)$/i.test(name)) return to('Hummer EV'); }
  if (mk === 'land rover') { if (/^\d{2,3}\s*["\u201d\u2033] ?WB$/i.test(name)) return to('Defender'); if (/^New Range Rover$/i.test(name)) return to('Range Rover'); }
  if (mk === 'mini') {
    if ((m = /^Cooper (Convertible|Coupe|Roadster|Countryman|Clubman|Paceman|Hardtop)\b/i.exec(name))) return to(m[1]);
    if (/^Cooper$/i.test(name) && y && y < 2021) return to('Hardtop');
  }
  if (mk === 'mitsubishi' && /^RVR$/i.test(name)) return to('Outlander Sport');
  if (mk === 'suzuki' && /^Grand Vitara XL-?7$/i.test(name)) return to('XL-7');
  if (mk === 'isuzu' && /^i-\d{3}$/i.test(name)) return to('i-Series');
  if (mk === 'mazda' && /^MX-5$/i.test(name)) return to('MX-5 Miata');
  if (mk === 'volkswagen') {
    if (/^Beetle$/i.test(name) && y >= 1998 && y <= 2010) return to('New Beetle');
    if (/^(Golf )?GTI$/i.test(name) && y) return to(y >= 2015 ? 'Golf GTI' : 'GTI');
  }
  if (mk === 'volvo' && (m = /^([A-Z]+\d+) ?CC$/i.exec(name))) return to(m[1] + ' Cross Country');
  return to(name);
}

// ---------- the Wheel-Size model for one pick: by name AND model year ----------
// Wheel-Size's model list says which years each model covers ("Suburban 1500" 1992-2014, "Suburban" 2015-2026). The pick is
// matched to the model that covers ITS year: the same name, then that name with more words after it, then a shorter name the pick
// starts with. A year Wheel-Size has not published yet (the coming model year) or skipped uses the year before, then the year after,
// and the answer says so (year !== the picked year). Sister brands are checked for the same name (a Chrysler "Intrepid" is a Dodge).
const wsNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const wsToks = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const wsIn = (m, y) => (m.years || []).some(r => { const p = String(r).split('-').map(Number); return y >= p[0] && y <= (p.length > 1 ? (p[1] || 2100) : p[0]); });
function wsScore(x, want) {
  const nx = wsNorm(x.name), w = wsNorm(want);
  if (!nx || !w) return 0;
  if (nx === w) return 100;
  if (wsNorm(x.slug) === w) return 95;                                                                  // "Bolt" -> "Bolt EV" (slug bolt), "Discovery" -> "Discovery 1"
  const tx = wsToks(x.name), tw = wsToks(want);
  if (tw.length < tx.length && tw.every((t, i) => tx[i] === t)) return 90 - (tx.length - tw.length);   // "Suburban" -> "Suburban 1500", "Q6" -> "Q6 e-tron"
  if (w.length >= 3 && nx.startsWith(w) && nx.length - w.length <= 4 && !/\d/.test(nx.slice(w.length))) return 80;   // "300" -> "300M", never "CX-9" -> "CX-90"
  if (tx.length < tw.length && tx.every((t, i) => tw[i] === t)) return 50 + tx.length;                  // "F-250 Super Duty" -> "F-250"
  if (nx.length >= 3 && w.startsWith(nx) && !/^\d/.test(w.slice(nx.length))) return 40;                 // "Cabriolet" -> "Cabrio", never "CX-50" -> "CX-5"
  return 0;
}
function wsMatch(list, want, year) {
  const y = Number(year), sc = (list || []).map((x, i) => ({ x, i, s: wsScore(x, want) })).filter(c => c.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
  const hit = (yy, ok) => { const c = sc.find(k => ok(k) && wsIn(k.x, yy)); return c ? { model: c.x.name, year: yy } : null; };
  const same = k => k.s === 100, exact = sc.filter(same);
  if (exact.length) {
    // The model is on the list under its own name. Another model may stand in only for years BEFORE that name began ("Suburban 1500"
    // for a 2008 Suburban); a year after its last one is never handed to a different car (an S6 is not an "S6 e-tron").
    const first = Math.min(...exact.flatMap(k => (k.x.years || []).map(r => parseInt(r, 10)).filter(Boolean)));
    return hit(y, same) || (y < first ? hit(y, k => !same(k)) : null) || hit(y - 1, same) || hit(y + 1, same);
  }
  return hit(y, () => true) || hit(y - 1, k => k.s >= 80) || hit(y + 1, k => k.s >= 80);
}
const WS_SIBS = { chrysler: ['Dodge', 'Plymouth'], plymouth: ['Dodge', 'Chrysler'], dodge: ['Chrysler', 'Plymouth'], chevrolet: ['GMC'], gmc: ['Chevrolet'], mercury: ['Ford'] };
// getList(make) -> [{ name, slug, years }] (Wheel-Size's models for that make) or null when it can't be read.
// -> { make, model, year, listed }: listed true = found for that year (year may be a neighbour), false = Wheel-Size has no such
// model/year, null = the list was not readable (ask by name as before).
async function wsResolve(year, make, model, getList) {
  const n = wheelSizeName(make, model, year), y = Number(year);
  const get = mk => Promise.resolve().then(() => getList(mk)).catch(() => null);
  const list = await get(n.make);
  if (!Array.isArray(list) || !list.length) return { make: n.make, model: n.model, year: y, listed: null };
  const raw = String(model || '').replace(/,.*$/, '').trim();
  const m = wsMatch(list, n.model, y) || (wsNorm(raw) !== wsNorm(n.model) && String(n.make).toLowerCase() === String(make).toLowerCase() ? wsMatch(list, raw, y) : null);
  if (m) return { make: n.make, model: m.model, year: m.year, listed: true };
  if (String(n.make).toLowerCase() === String(make).toLowerCase()) for (const sib of WS_SIBS[String(make || '').toLowerCase()] || []) {
    const hit = ((await get(sib)) || []).find(x => wsNorm(x.name) === wsNorm(n.model) && wsIn(x, y));
    if (hit) return { make: sib, model: hit.name, year: y, listed: true };
  }
  return { make: n.make, model: n.model, year: y, listed: false };
}
// Wheel-Size's models for one make, through the ops backend's wheel-size function (it caches them 7 days). Remembered a day here.
const WS_LISTS = new Map();
async function wsModels(base, make, fetchJson) {
  const key = String(make || '').toLowerCase(), hit = WS_LISTS.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.list;
  const j = await fetchJson(base + '?a=models&make=' + encodeURIComponent(make));
  const list = j && j.ok && Array.isArray(j.models) ? j.models.filter(x => x && x.name).map(x => ({ name: String(x.name), slug: String(x.slug || ''), years: Array.isArray(x.years) ? x.years.map(String) : [] })) : null;
  if (list && list.length) { WS_LISTS.set(key, { at: Date.now(), list }); if (WS_LISTS.size > 200) WS_LISTS.delete(WS_LISTS.keys().next().value); }
  return list;
}

// ---------- NHTSA vPIC models (cars, trucks and SUVs for one make and year) ----------
const NHTSA = 'https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeYear/make/';
const KINDS = ['car', 'truck', 'mpv'];
const memo = new Map(); // "2020|ford" -> { at, list }
async function models(year, make, fetchJson) {
  const mk = knownMake(make); if (!mk) return [];
  const key = year + '|' + mk.toLowerCase(), hit = memo.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.list;
  const got = await Promise.all(KINDS.map(k => fetchJson(NHTSA + encodeURIComponent(mk) + '/modelyear/' + encodeURIComponent(year) + '/vehicletype/' + k + '?format=json')
    .then(j => ((j && j.Results) || []).map(r => r && r.Model_Name)).catch(() => null)));
  if (got.every(g => g === null)) { const e = new Error('upstream'); e.code = 'upstream'; e.status = 503; throw e; }
  let list = displayModels(mk, [].concat(...got.filter(Boolean)));
  // NHTSA keeps Scion under Toyota ("Scion tC") and the 2011-2012 Ram trucks under Dodge ("Ram"): an empty list otherwise
  if (!list.length && mk === 'Scion') list = (await models(year, 'Toyota', fetchJson).catch(() => [])).filter(n => /^Scion /i.test(n)).map(n => n.replace(/^Scion /i, ''));
  if (!list.length && mk === 'Ram' && Number(year) >= 2011 && Number(year) <= 2012) list = ['1500', '2500', '3500'];
  if (list.length) { memo.set(key, { at: Date.now(), list }); if (memo.size > 3000) memo.delete(memo.keys().next().value); }
  return list;
}
const _reset = () => { memo.clear(); WS_LISTS.clear(); };

module.exports = { makes, knownMake, displayModels, candidates, models, wheelSizeName, wsMatch, wsResolve, wsModels, MAX_TRIES, _reset };
