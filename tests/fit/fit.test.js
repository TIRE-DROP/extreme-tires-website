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
