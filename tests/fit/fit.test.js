// Rules behind "Fits your vehicle" and the Good / Better / Best tires on wheel pages (site/fit/et-fit.js).
const test = require('node:test');
const assert = require('node:assert');
const R = require('../../site/fit/et-fit.js');

const JEEP = { bolts: ['5x127'], hubs: [71.6], minRim: 17, rims: [{ d: 17, w: 7.5, et: 44.45 }, { d: 20, w: 8, et: 44.45 }], tires: [{ size: '245/75R17', axles: ['all'], oe: true, load: 112 }, { size: '275/55R20', axles: ['all'], oe: true, load: 113 }] };
const MUSTANG = { bolts: ['5x114.3'], hubs: [70.5], minRim: 19, rims: [{ d: 17, w: 7.5, et: 37.5 }, { d: 19, w: 9, et: 45 }], tires: [{ size: '275/40R19', axles: ['rear'], oe: true, load: 101 }] };
const wheel = (d, w, boltPattern, offset) => ({ size: { diameter: d, width: w, boltPattern, offset } });
const tire = (w, a, d, finish) => ({ size: { width: w, aspectRatio: a, diameter: d }, finish });
const why = r => r.l.map(x => x[0]);

test('wheel: "Fits" only when bolts, bore, diameter and position are all on file and agree', () => {
  assert.strictEqual(R.wheelFit(wheel(17, 8, '5X127', 40), { centerbore: '78.1' }, JEEP).s, 'yes');
  assert.strictEqual(R.wheelFit(wheel(17, 8, '5X127', 40), null, JEEP).s, 'check'); // center bore not on file
  assert.strictEqual(R.wheelFit(wheel(17, 8, '5X127', null), { centerbore: 78.1 }, JEEP).s, 'check'); // no offset
  assert.deepStrictEqual(why(R.wheelFit(wheel(17, 9, '5X127', -12), { centerbore: 78.1 }, JEEP)).slice(-1), ['out']);
  assert.strictEqual(R.wheelFit(wheel(24, 9, '5X127', 35), { centerbore: 78.1 }, JEEP).s, 'check');
});
test('wheel: wrong bolts or a center opening that is too small does not fit; undrilled wheels ask', () => {
  assert.deepStrictEqual(R.wheelFit(wheel(17, 8, '5X114.3/5X120', 40), { centerbore: 78.1 }, JEEP).s, 'no');
  assert.deepStrictEqual(why(R.wheelFit(wheel(17, 8, '5X127', 40), { centerbore: 66.1 }, JEEP)), ['hub-no']);
  assert.strictEqual(R.wheelFit(wheel(17, 8, 'BLANK', 40), {}, JEEP).s, 'check');
  assert.strictEqual(R.wheelFit(wheel(17, 8, '5X127', 40), {}, { bolts: [], bolt: '' }).s, 'check');
});
test('wheel: smaller than the big-brake version needs is never a plain "Fits"', () => {
  assert.ok(why(R.wheelFit(wheel(17, 7.5, '5X114.3', 40), { centerbore: 73.1 }, MUSTANG)).includes('brake'));
});
test('tire: factory size with enough load fits; a lower or unknown load index has to be confirmed', () => {
  assert.strictEqual(R.tireFit(tire(245, 75, 17, 'Light truck (LT) · 121/118S'), JEEP).s, 'yes');
  assert.strictEqual(R.tireFit(tire(245, 75, 17, '104T · 50K-mile warranty'), JEEP).s, 'check');
  assert.strictEqual(R.tireFit(tire(245, 75, 17, null), JEEP).s, 'check');
  assert.strictEqual(R.tireFit(tire(245, 75, 17, null), JEEP, { loadIndex: '121' }).s, 'yes');
  assert.strictEqual(R.tireFit(tire(275, 40, 19, '101Y'), MUSTANG).h, 'rear');
  assert.strictEqual(R.tireFit(tire(225, 45, 17, '94W'), JEEP).s, 'no');
  assert.strictEqual(R.tireFit(tire(225, 45, 16, '94W'), JEEP).h, 'rim');
});

const t = (brand, price, o) => ({ brand, name: 'X', price: { display: price }, stock: { status: 'in_stock' }, finish: '100H', ...o });
const names = p => p.map(x => (x ? x.brand + ' ' + x.price.display : null));
test('Good / Better / Best: by brand tier, prices go up', () => {
  assert.deepStrictEqual(names(R.pick([t('Michelin', 200), t('Ironman', 90), t('Capitol', 80), t('Falken', 120), t('Pirelli', 100)])), ['Capitol 80', 'Ironman 90', 'Pirelli 100']);
  assert.deepStrictEqual(names(R.pick([t('Michelin', 200), t('Ironman', 90), t('Falken', 120)])), ['Ironman 90', 'Falken 120', 'Michelin 200']);
  assert.deepStrictEqual(names(R.pick([t('Capitol', 80), t('Ironman', 90)])), ['Capitol 80', 'Ironman 90', null]); // never call another brand "Best"
});
test('Good / Better / Best: no price, no stock, winter, trailer and UTV tires are left out; 8-lug trucks get LT only', () => {
  assert.deepStrictEqual(names(R.pick([t('Capitol', null), t('Capitol', 50, { stock: { status: 'call' } }), t('Capitol', 60, { finish: 'Trailer' }), t('Michelin', 70, { name: 'X-Ice Snow' }), t('EFX', 40)])), [null, null, null]);
  assert.strictEqual(R.needsLT({ boltPattern: '8X170', diameter: 20 }), true);
  assert.deepStrictEqual(names(R.pick([t('Capitol', 80), t('Capitol', 95, { finish: 'Light truck (LT) · Load range E' })], true)).slice(0, 1), ['Capitol 95']);
});
test('tire sizes for a wheel: right rim, approved width, the vehicle size first; none for UTV wheels', () => {
  const a = R.sizesFor({ diameter: 17, width: 8, boltPattern: '5X127', offset: 40 }, JEEP);
  assert.deepStrictEqual([a[0].z, a[0].src], ['245/75R17', 'factory']);
  const b = R.sizesFor({ diameter: 17, width: 7.5, boltPattern: '5X114.3', offset: 45 }, null);
  assert.ok(b.length && b.every(x => x.d === 17 && x.w >= 205 && x.w <= 255));
  assert.deepStrictEqual(R.sizesFor({ diameter: 20, width: 7, boltPattern: '4X137', offset: 10 }, null), []);
});

const V8 = { name: '5.0L V8, 460 hp', bolt: '5x114.3', hub: '70.5', bolts: ['5x114.3'], hubs: [70.5], minRim: 18, rims: [{ d: 18, w: 8, et: 40 }], tires: [{ size: '235/50R18', axles: ['all'], oe: true, load: 97, speeds: ['W'] }],
  setups: [{ oe: true, front: { tire: '235/50ZR18', d: 18, w: 8, et: 40 }, rear: null }, { oe: false, front: { tire: '245/45R18', d: 18, w: 8, et: 40 }, rear: null }] };
const I4 = { ...V8, name: '2.3L I4, 310 hp', minRim: 17, rims: [{ d: 17, w: 7.5, et: 37.5 }], tires: [{ size: '235/55R17', axles: ['all'], oe: true, load: 99, speeds: ['H'] }],
  setups: [{ oe: true, front: { tire: '235/55R17', d: 17, w: 7.5, et: 37.5 }, rear: null }, { oe: true, front: { tire: '245/45R18', d: 18, w: 8, et: 40 }, rear: null }] };
const PONY = { bolts: ['5x114.3'], hubs: [70.5], minRim: 18, rims: [...V8.rims, ...I4.rims], tires: [...V8.tires, ...I4.tires], versions: [V8, I4] };
test('version: the picked version is checked on its own; an unknown one means all versions', () => {
  const w = wheel(17, 7.5, '5X114.3', 40), at = n => R.wheelFit(w, { centerbore: 73.1 }, R.pickVersion(PONY, n));
  assert.ok(why(at('')).includes('brake')); assert.ok(why(at(V8.name)).includes('small')); assert.strictEqual(at(I4.name).s, 'yes');
  assert.strictEqual(R.pickVersion(PONY, 'gone'), PONY); assert.strictEqual(R.pickVersion(null, 'x'), null);
  assert.strictEqual(R.tireFit(tire(235, 55, 17, '99H'), R.pickVersion(PONY, V8.name)).h, 'rim');
  assert.strictEqual(R.tireFit(tire(235, 55, 17, '99H'), R.pickVersion(PONY, I4.name)).s, 'yes');
});
test('version: factory setups listed once, factory before optional', () => {
  assert.deepStrictEqual(R.setups(PONY).map(x => [x.front.tire, x.oe]), [['235/50ZR18', true], ['245/45R18', true], ['235/55R17', true]]);
  assert.deepStrictEqual(R.setups(R.pickVersion(PONY, V8.name)).map(x => x.oe), [true, false]);
});
test('wheel: a larger center bore clears the hub and asks for hub rings', () => {
  assert.deepStrictEqual(R.wheelFit(wheel(17, 8, '5X127', 40), { centerbore: 78.1 }, JEEP).l[1], ['hub-ring', 78.1, 71.6]);
  assert.deepStrictEqual(R.wheelFit(wheel(17, 8, '5X127', 40), { centerbore: 71.6 }, JEEP).l[1], ['hub-ok']);
});
test('tire: speed rating under every factory listing has to be confirmed; under some of them says so', () => {
  const f = sp => ({ tires: [{ size: '235/50R18', axles: ['all'], oe: true, load: 97, speeds: sp }] }), at = (fin, sp, specs) => R.tireFit(tire(235, 50, 18, fin), f(sp), specs);
  assert.deepStrictEqual([at('101H', ['W']).s, why(at('101H', ['W'])).pop()], ['check', 'speed']);
  assert.deepStrictEqual([at('101V', ['Y', 'H']).s, why(at('101V', ['Y', 'H'])).pop()], ['yes', 'speed-some']);
  assert.strictEqual(why(at('101(Y)', ['Y'])).pop(), 'speed-ok'); assert.strictEqual(why(at('101W XL', ['W'])).pop(), 'speed-ok');
  assert.strictEqual(at(null, ['W'], { loadIndex: '101', speedRating: 'H' }).s, 'check'); assert.strictEqual(at('Light truck (LT) · 121/118S', ['T']).s, 'check');
});
test('account vehicles: work-order names read well, the same car is listed once', () => {
  const n = (make, model) => { const v = R.nice({ year: 2020, make, model }); return v.make + ' ' + v.model; };
  assert.deepStrictEqual([n('FORD', 'F150 SUPERCREW'), n('TESLA', 'Y'), n('BMW', '328I XDRIVE'), n('MERCEDES-BENZ', 'GLE350'), n('LAND ROVER', 'RANGE ROVER SPORT'), n('Honda', 'Civic'), n('RAM', '1500'), n('GMC', 'GMC YUKON XL')],
    ['Ford F-150 Supercrew', 'Tesla Model Y', 'BMW 328i xDrive', 'Mercedes-Benz GLE350', 'Land Rover Range Rover Sport', 'Honda Civic', 'Ram 1500', 'GMC Yukon XL']);
  const l = R.cars([{ year: 2021, make: 'Toyota', model: 'RAV4', nickname: 'Work car' }], [{ year: 2021, make: 'TOYOTA', model: 'RAV4' }, { year: 2020, make: 'FORD', model: 'F-150' }, { year: 2019, make: '', model: 'X' }, null]);
  assert.deepStrictEqual(l.map(v => v.make + ' ' + v.model + ' ' + v.nick), ['Toyota RAV4 Work car', 'Ford F-150 ']);
  assert.deepStrictEqual(R.cars(), []);
});
test('account vehicles: a name is matched to the model list only when it can mean one model', () => {
  const F = ['F-150', 'F-250 Super Duty', 'Mustang'], C = ['Silverado 1500', 'Silverado 2500 HD'], M = ['CX-5', 'CX-9'];
  assert.deepStrictEqual([R.matchModel('F150 SUPERCREW', F), R.matchModel('F-250', F), R.matchModel('MUSTANG GT', F), R.matchModel('SILVERADO 1500 CREW', C)], ['F-150', 'F-250 Super Duty', 'Mustang', 'Silverado 1500']);
  assert.deepStrictEqual([R.matchModel('SILVERADO', C), R.matchModel('MAVRICK', F), R.matchModel('CX-50', M), R.matchModel('', F), R.matchModel('F-150', null)], [null, null, null, null, null]);
});
/* ---------- the "Fits" badges on the lists ---------- */
test('list badge, wheel: green only with the center bore on file, else the bolt pattern answer', () => {
  const w = { ...wheel(17, 8, '5X127', 40), centerbore: 71.6 }, b = R.listFit('wheel', w, JEEP);
  assert.deepStrictEqual([b.s, b.t], ['yes', 'Fits your vehicle']);
  assert.strictEqual(R.listFit('wheel', wheel(17, 8, '5X127', 40), JEEP).t, 'Bolt pattern matches');
  assert.strictEqual(R.listFit('wheel', wheel(17, 8, '6X135', 40), JEEP).t, 'This size does not fit');
  assert.strictEqual(R.listFit('wheel', { ...wheel(17, 8, '5X127', 40), centerbore: 60 }, JEEP).s, 'no');
  assert.strictEqual(R.listFit('wheel', wheel(14, 7, '4X137', 10), JEEP), null, 'UTV wheel'); assert.strictEqual(R.listFit('wheel', wheel(20, 9, 'BLANK', 0), JEEP), null, 'drilled to order');
  assert.strictEqual(R.listFit('wheel', w, null), null, 'no vehicle');
  assert.deepStrictEqual([R.listFit('wheel', { ...w, trailer: true }, JEEP).t, R.wheelFit({ ...w, trailer: true }, { centerbore: 71.6 }, JEEP).s], ['For trailers only', 'no']);
});
test('list badge, tire: factory size, not a factory size, trailer tire', () => {
  const f = { tires: [{ size: '235/50R18', axles: ['all'], oe: true, load: 97 }, { size: '265/45R18', axles: ['rear'], oe: true, load: 97 }] }, t = (w, a, d, fin) => R.listFit('tire', tire(w, a, d, fin), f);
  assert.deepStrictEqual([t(235, 50, 18, '101V').t, t(265, 45, 18, '101V').t, t(235, 50, 18, '94V').t, t(235, 55, 18, '101V').t, t(225, 65, 17, '101V').t], ['Fits your vehicle', 'Fits the rear', 'Size matches', 'Not a factory size', 'Not a factory size']);
  assert.deepStrictEqual([t(235, 50, 18, 'Trailer (ST) · 101V').t, R.tireFit(tire(235, 50, 18, 'Trailer (ST) · 101V'), f).s], ['For trailers only', 'no']);
});
test('one card for a wheel design: the size that fits goes first; none fits = no badge on the design', () => {
  const no = { ...wheel(17, 8, '6X135', 40), sku: 'a' }, big = { ...wheel(26, 10, '5X127', 40), sku: 'b' }, bolt = { ...wheel(17, 8, '5X127', 40), sku: 'c' }, yes = { ...bolt, sku: 'd', centerbore: 71.6 };
  assert.deepStrictEqual(R.bestFirst('wheel', [no, big, bolt, yes], JEEP).map(x => x.sku), ['d', 'a', 'b', 'c']);
  assert.deepStrictEqual(R.bestFirst('wheel', [no, big, bolt], JEEP).map(x => x.sku), ['c', 'a', 'b']);
  const l = [no, { ...no, sku: 'e' }]; assert.strictEqual(R.bestFirst('wheel', l, JEEP), l); assert.strictEqual(R.cardFit('wheel', l, JEEP), null); assert.strictEqual(R.cardFit('wheel', [no], JEEP).s, 'no');
});
test('vehicle bar: bolt patterns as the finder writes them, factory sizes first, staggered sizes marked', () => {
  assert.deepStrictEqual(R.boltsOf({ bolts: ['5x114.3', '5X114.3', '5x127'] }), ['5X114.3', '5X127']); assert.deepStrictEqual(R.boltsOf(null), []);
  assert.deepStrictEqual(R.sizesOf({ tires: [{ size: '245/45R18', axles: ['all'] }, { size: '235/50R18', oe: true, axles: ['front'] }, { size: '235/50R18', axles: ['all'] }] }), [{ z: '235/50R18', at: 'front' }, { z: '245/45R18', at: '' }]);
});
