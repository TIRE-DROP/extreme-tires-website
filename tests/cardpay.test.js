/* Card form (site/pay/et-cardpay.js): what the shopper sees when the answer to a charge gets lost. Fake Clover, fake server, no real card.
   Run: node tests/cardpay.test.js   (needs playwright) */
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const FILE = (f) => fs.readFileSync(path.join(__dirname, '../site/pay', f), 'utf8');
let fails = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : ' :: ' + JSON.stringify(x))); if (!c) fails++; };
const SDK = `window.Clover=function(){return{elements:function(){return{create:function(){return{mount:function(){},addEventListener:function(){}}}}},createToken:function(){return Promise.resolve({token:'clv_1TSTabcdefghijkl',card:{brand:'VISA',last4:'4242'}})}}};
  window.Clover3DS=function(){this.getBrowserInfo=function(){return{}};this.perform3DSChallenge=function(){setTimeout(function(){document.dispatchEvent(new CustomEvent('executePatch',{detail:{status:'CHALLENGE_FLOW_COMPLETED'}}))},50)}};`;
const INIT = { ok: true, session: 'emb-0123abcd-0123-4abc-8def-0123456789ab', public_key: 'pub', merchant_id: 'M', env: 'production', amount_cents: 100, order: { order_no: 55, lines: [], total_cents: 100 }, google_pay: false };
const CHECKING = { ok: false, reason: 'locked', checking: true }, PAID = { ok: true, paid: true };

// answers: { act: [answer, ...] } the last one repeats. 'drop' = connection lost, '504' = gateway time-out page
async function run(browser, answers, { lang = 'en', click = true, seconds = 30 } = {}) {
  const ctx = await browser.newContext({ locale: lang === 'es' ? 'es-US' : 'en-US' }), p = await ctx.newPage(), n = {};
  p.on('pageerror', (e) => ok(false, 'page error ' + e.message));
  await p.clock.install();
  await p.route('**/*', async (r) => {
    const u = r.request().url(), h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (u.startsWith('https://pay.extremetires.com/?')) return r.fulfill({ contentType: 'text/html', body: FILE('index.html').replace('lang="en"', `lang="${lang}"`) });
    if (u.endsWith('/pay/et-cardpay.js')) return r.fulfill({ contentType: 'application/javascript; charset=utf-8', body: FILE('et-cardpay.js') });
    if (/clover\.com\/.*\.js/.test(u)) return r.fulfill({ contentType: 'application/javascript', body: SDK });
    if (u.includes('order-received')) return r.fulfill({ contentType: 'text/html', body: 'thanks' });
    const act = (/clover-card\?act=(\w+)/.exec(u) || [])[1]; if (!act) return r.abort();
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h });
    n[act] = (n[act] || 0) + 1; const q = answers[act] || [], a = q.length > 1 ? q.shift() : q[0];
    if (a === 'drop') return r.abort('connectionreset');
    if (a === '504') return r.fulfill({ status: 504, headers: h, contentType: 'application/json', body: '{"code":"IDLE_TIMEOUT","message":"x"}' });
    return r.fulfill({ headers: h, contentType: 'application/json', body: JSON.stringify(a) });
  });
  await p.goto('https://pay.extremetires.com/?t=ABCDEFGHIJKLMNOPQRST');
  const go = async (s) => { for (let i = 0; i < s; i += 2) { await p.clock.runFor(2000); await new Promise((z) => setTimeout(z, 25)); } };
  await go(click ? 2 : seconds);
  if (click) { await p.click('#etp-pay'); await go(seconds); }
  const see = await p.evaluate(() => { const v = (q) => { const e = document.querySelector(q); return !!e && !!e.offsetParent && !e.disabled; };
    return { url: location.href, msg: (document.querySelector('#etp-msg:not([hidden])') || {}).textContent || '', busy: (document.querySelector('.etp-busy') || {}).textContent || '', pay: v('#etp-pay'), hosted: v('#etp-hosted') }; });
  await ctx.close(); return { ...see, n };
}
(async () => {
  const b = await chromium.launch();
  const jobs = [
    ['normal payment', { card_charge: [PAID] }, {}, (x) => /order-received\?order=55/.test(x.url) && x.n.card_charge === 1 && !x.n.card_status],
    ['declined: same words as before, Pay stays', { card_charge: [{ ok: false, reason: 'declined' }] }, {}, (x) => /was declined/.test(x.msg) && x.pay && !x.n.card_status],
    ['signal lost, Clover took the money: ends on the thank-you page', { card_charge: ['drop'], card_status: [CHECKING, 'drop', CHECKING, PAID] }, {}, (x) => /order-received/.test(x.url) && x.n.card_charge === 1],
    ['signal lost: while asking, the page says it is confirming', { card_charge: ['drop'], card_status: [CHECKING] }, { seconds: 20 }, (x) => /Confirming your payment/.test(x.busy) && !x.pay && !x.msg],
    ['gateway time-out counts as lost, not as "nothing charged"', { card_charge: ['504'], card_status: [CHECKING] }, { seconds: 20 }, (x) => /Confirming/.test(x.busy) && !x.msg],
    ['signal lost before the server got it: asks for 12 s, then try again', { card_charge: ['drop'], card_status: [{ ok: false, reason: 'busy' }] }, {}, (x) => /Nothing was charged/.test(x.msg) && x.pay && x.n.card_status >= 3],
    ['server unsure for 3 minutes: do not pay again, Pay + Clover link gone', { card_charge: [CHECKING], card_status: [CHECKING] }, { seconds: 200 }, (x) => /do not pay again/.test(x.msg) && /281-4200/.test(x.msg) && !/Nothing was charged/.test(x.msg) && !x.pay && !x.hosted && !x.busy && x.n.card_charge === 1],
    ['same in Spanish', { card_charge: [CHECKING], card_status: [CHECKING] }, { seconds: 200, lang: 'es' }, (x) => /no pagues otra vez/.test(x.msg)],
    ['server finds nothing: may try again', { card_charge: [CHECKING], card_status: [CHECKING, { ok: false, reason: 'busy' }] }, {}, (x) => /Nothing was charged/.test(x.msg) && x.pay && x.hosted],
    ['bank check answer lost: found paid', { card_charge: [{ ok: true, next: 'challenge', charge: 'CHG333', data: {} }], card_finalize: ['drop'], card_status: [PAID] }, {}, (x) => /order-received/.test(x.url) && x.n.card_finalize === 1],
    ['order locked by declines: as before', { card_charge: [{ ok: false, reason: 'locked' }] }, {}, (x) => /payments for this order are paused/.test(x.msg) && !x.pay && !x.n.card_status],
    ['reload while confirming: form opens once it is clear', { card_init: [CHECKING, CHECKING, INIT] }, { click: false }, (x) => x.pay && x.n.card_init === 3],
    ['reload, still not clear: the "call us" box, no form', { card_init: [CHECKING] }, { click: false, seconds: 60 }, (x) => !x.pay && x.n.card_init === 7],
  ];
  await Promise.all(jobs.map(async ([m, a, o, t]) => { const x = await run(b, { card_init: [INIT], ...a }, o); ok(t(x), m, x); }));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
