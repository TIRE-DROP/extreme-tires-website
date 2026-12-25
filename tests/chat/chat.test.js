// Run: node --test tests/chat/
'use strict';
process.env.MARKET_PRICES = 'off';
process.env.WHEEL_SIZE_OFF = '1';
process.env.WHEELPROS_SHOW_PRICES = '1'; // chat tests use priced items; the call-for-price default is tested in tests/wheelpros
const test = require('node:test');
const assert = require('node:assert');
const C = require('../../lib/wheelpros/core');
const A = require('../../lib/wheelpros/atd');
const chat = require('../../lib/chat/chat');
A._setData({ items: [] });

function fakeRes() { return { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; }, json() { return JSON.parse(this.body); } }; }
async function call({ method = 'POST', body, origin = 'https://extremetires.com', url = '/api/chat/', headers = {} } = {}) {
  const req = { method, url, body, headers: { 'x-forwarded-for': '9.9.9.' + Math.floor(Math.random() * 250), ...(origin ? { origin } : {}), ...headers } };
  const res = fakeRes(); await chat.handler(req, res); return res;
}
function withEnv(env, fn) {
  return async () => {
    const keys = ['CHAT_ENABLED', 'CHAT_PREVIEW_KEY', 'CHAT_MODEL', 'AI_GATEWAY_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_PROXY_SECRET', 'CLAUDE_PROXY_URL', 'CHAT_AI_OFF', 'CHAT_SIGNIN_OFF', 'CHAT_ACCOUNT_URL', 'CHAT_STAFF_OFF', 'WHEELPROS_MOCK', 'WHEELPROS_USERNAME', 'WHEELPROS_PASSWORD', 'WHEELPROS_MARKUP_PCT', 'VERCEL_OIDC_TOKEN'];
    const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
    keys.forEach(k => delete process.env[k]); Object.assign(process.env, { WHEELPROS_MOCK: '1', WHEELPROS_MARKUP_PCT: '30', CHAT_SIGNIN_OFF: '1' }, env);   // sign-in has its own tests below
    chat._reset(); C._resetRateLimit(); chat._fetch = null; chat._anthropic = null; chat._pageFetch = async () => ({ ok: false, status: 404 });
    try { await fn(); } finally { keys.forEach(k => { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }); chat._fetch = null; chat._anthropic = null; chat._pageFetch = null; }
  };
}
const VEH = { year: 2020, make: 'Ford', model: 'F-150' };

test('off by default: GET says disabled, POST refused', withEnv({}, async () => {
  const g = await call({ method: 'GET' });
  assert.strictEqual(g.statusCode, 200); assert.strictEqual(g.json().enabled, false); assert.strictEqual(g.json().preview, false);
  const p = await call({ body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.strictEqual(p.statusCode, 403); assert.strictEqual(p.json().error, 'off');
}));

test('preview key opens it while off; a wrong key does not', withEnv({ CHAT_PREVIEW_KEY: 'k'.repeat(24), CHAT_AI_OFF: '1' }, async () => {
  assert.strictEqual((await call({ method: 'GET', url: '/api/chat/?key=' + 'k'.repeat(24) })).json().preview, true);
  assert.strictEqual((await call({ body: { key: 'x'.repeat(24), messages: [] } })).statusCode, 403);
  const r = await call({ body: { key: 'k'.repeat(24), messages: [], vehicle: VEH } });
  assert.strictEqual(r.statusCode, 200);
}));

test('foreign origin refused', withEnv({ CHAT_ENABLED: '1' }, async () => {
  assert.strictEqual((await call({ origin: 'https://evil.example', body: {} })).statusCode, 403);
}));

test('guided mode (no AI): factory fitment + wheel cards from the catalog, quote/call actions, no cost', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  const r = await call({ body: { messages: [{ role: 'user', content: 'what fits?' }], vehicle: VEH, lang: 'en' } });
  assert.strictEqual(r.statusCode, 200);
  const j = r.json();
  assert.strictEqual(j.mode, 'guided');
  assert.match(j.reply, /bolt pattern 6x135/);
  assert.ok(j.cards.length > 0 && j.cards.length <= 4);
  for (const c of j.cards) { assert.ok(c.sku && c.name); assert.ok(c.price === null || typeof c.price === 'number'); }
  assert.ok(j.actions.includes('quote') && j.actions.includes('call'));
  assert.ok(!/nip|cost/i.test(r.body), 'cost leaked');
}));

test('guided mode without a vehicle asks for one (Spanish too)', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  const j = (await call({ body: { messages: [{ role: 'user', content: 'hola' }], lang: 'es' } })).json();
  assert.match(j.reply, /Elija su vehículo/);
  assert.deepStrictEqual(j.cards, []);
}));

test('AI mode: tools run against real data and cards only carry SKUs the tools returned', withEnv({ CHAT_ENABLED: '1', AI_GATEWAY_API_KEY: 'test' }, async () => {
  const sent = [];
  let step = 0;
  chat._fetch = async (url, init) => {
    const body = JSON.parse(init.body); sent.push(body);
    assert.strictEqual(url, 'https://ai-gateway.vercel.sh/v1/chat/completions');
    assert.strictEqual(init.headers.authorization, 'Bearer test');
    step++;
    const msg = (m) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: m }] }) });
    if (step === 1) return msg({ role: 'assistant', content: '', tool_calls: [
      { id: 'a', type: 'function', function: { name: 'vehicle_fitment', arguments: JSON.stringify(VEH) } },
      { id: 'b', type: 'function', function: { name: 'search_wheels', arguments: JSON.stringify({ ...VEH, maxPrice: 100000 }) } }] });
    if (step === 2) {
      const tool = body.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
      const wheels = tool[1].wheels; assert.ok(wheels.length > 0);
      return msg({ role: 'assistant', content: '', tool_calls: [
        { id: 'c', type: 'function', function: { name: 'show_wheels', arguments: JSON.stringify({ skus: [wheels[0].sku, 'MADE-UP-SKU'] }) } },
        { id: 'd', type: 'function', function: { name: 'offer_contact', arguments: JSON.stringify({ options: ['quote', 'call'], wheel_sku: wheels[0].sku }) } }] });
    }
    return msg({ role: 'assistant', content: 'Your F-150 uses 6x135. Here is a great pick.' });
  };
  const r = await call({ body: { messages: [{ role: 'assistant', content: 'Hi!' }, { role: 'user', content: 'wheels for my truck' }], vehicle: VEH } });
  const j = r.json();
  assert.strictEqual(j.mode, 'ai');
  assert.strictEqual(j.reply, 'Your F-150 uses 6x135. Here is a great pick.');
  assert.strictEqual(j.cards.length, 1, 'the made-up SKU is dropped');
  assert.deepStrictEqual(j.actions, ['quote', 'call']);
  assert.ok(j.quoteWheel && j.quoteWheel.sku === j.cards[0].sku);
  assert.strictEqual(sent[0].messages[0].role, 'system');
  assert.strictEqual(sent[0].messages[1].role, 'user', 'greeting is not sent as the first turn');
  assert.match(sent[0].messages[0].content, /Never guess them/);
  assert.ok(!/nip|cost/i.test(r.body));
  assert.ok(!sent.some(b => /nip|dealerCost/i.test(JSON.stringify(b.messages))), 'cost reached the AI');
}));

test('AI failure falls back to guided answer', withEnv({ CHAT_ENABLED: '1', AI_GATEWAY_API_KEY: 'test' }, async () => {
  chat._fetch = async () => ({ ok: false, status: 402, json: async () => ({}) });
  const j = (await call({ body: { messages: [{ role: 'user', content: 'hi' }], vehicle: VEH } })).json();
  assert.strictEqual(j.mode, 'guided'); assert.ok(j.cards.length > 0);
}));

test('OIDC header is used when no API key is set', withEnv({ CHAT_ENABLED: '1' }, async () => {
  let auth = null;
  chat._fetch = async (u, init) => { auth = init.headers.authorization; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Hello!' } }] }) }; };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'hi' }] }, headers: { 'x-vercel-oidc-token': 'oidc123' } })).json();
  assert.strictEqual(auth, 'Bearer oidc123'); assert.strictEqual(j.reply, 'Hello!');
}));

test('rate limit per IP', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  let last;
  for (let i = 0; i < 21; i++) { const req = { method: 'POST', url: '/api/chat/', body: { messages: [{ role: 'user', content: 'x' }] }, headers: { 'x-forwarded-for': '7.7.7.7', origin: 'https://extremetires.com' } }; last = fakeRes(); await chat.handler(req, last); }
  assert.strictEqual(last.statusCode, 429);
}));

test('site guide: finds the right page or blog guide, English and Spanish', () => {
  const t = q => chat.searchGuide(q).map(g => g.u);
  assert.match(t('why does my steering wheel shake')[0], /blogs\/news\/steering-wheel-vibration-causes$/);
  assert.match(t("what's my tire size")[0], /pages\/tire-size$/);
  assert.match(t('tengo un clavo en la goma')[0], /nail-in-tire-what-to-do$/);
  assert.match(t('how do I claim a rebate')[0], /pages\/rebates$/);
  assert.deepStrictEqual(t('hello'), []);
  for (const g of require('../../lib/chat/site-guide.json')) assert.match(g.u, /^https:\/\/extremetires\.com\//);
});

test('guided mode answers a tire question with guide links, but a car problem gets call/book and no how-to', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  const p = (await call({ body: { messages: [{ role: 'user', content: 'my TPMS light came on' }], lang: 'en' } })).json();
  assert.strictEqual(p.mode, 'guided'); assert.strictEqual(p.links.length, 0);
  assert.match(p.reply, /techs will check/); assert.ok(p.actions.includes('call') && p.actions.includes('book'));
  const es = (await call({ body: { messages: [{ role: 'user', content: 'mi carro hace un ruido al frenar' }], lang: 'es' } })).json();
  assert.match(es.reply, /técnicos/); assert.strictEqual(es.links.length, 0);
  // a wheel question with a vehicle still gets wheel cards, not links
  const w = (await call({ body: { messages: [{ role: 'user', content: 'show me 20 inch wheels' }], vehicle: VEH } })).json();
  assert.ok(w.cards.length > 0); assert.strictEqual(w.links.length, 0);
}));

test('system prompt forbids repair advice and sends car problems to a call or booking', () => {
  const p = chat.systemPrompt({ lang: 'en', vehicle: null });
  assert.match(p, /NO REPAIR ADVICE/); assert.match(p, /never name likely causes/);
  assert.doesNotMatch(p, /what symptoms usually mean/);
});

const SESS = 'a'.repeat(64);
test('sign-in: no session = 401 sign_in, nothing else runs', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1', CHAT_SIGNIN_OFF: '' }, async () => {
  let hit = 0; chat._fetch = async () => { hit++; return new Response('{}', { status: 500 }); };
  const r = await call({ body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.strictEqual(r.statusCode, 401); assert.strictEqual(r.json().error, 'sign_in'); assert.strictEqual(hit, 0);
  assert.strictEqual((await call({ method: 'GET' })).json().signin, true);
}));

test('sign-in: good session answers (checked once, then remembered); ended session = 401', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1', CHAT_SIGNIN_OFF: '' }, async () => {
  const seen = [];
  chat._fetch = async (url, init) => { seen.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.parse(init.body).s === SESS ? '{"ok":true}' : '{"ok":false,"error":"signed_out"}', { status: JSON.parse(init.body).s === SESS ? 200 : 401 }); };
  const a = await call({ body: { s: SESS, messages: [{ role: 'user', content: 'hi' }], vehicle: VEH } });
  assert.strictEqual(a.statusCode, 200);
  assert.strictEqual(seen.length, 1); assert.match(seen[0].url, /functions\/v1\/account$/); assert.deepStrictEqual(seen[0].body, { a: 'check', s: SESS });
  assert.strictEqual((await call({ body: { s: SESS, messages: [{ role: 'user', content: 'hi' }] } })).statusCode, 200);
  assert.strictEqual(seen.length, 1, 'second message uses the remembered check');
  assert.strictEqual((await call({ body: { s: 'b'.repeat(64), messages: [{ role: 'user', content: 'hi' }] } })).statusCode, 401);
}));

test('sign-in: account service down = 503 with a call line (not a sign-in wall); preview key skips sign-in', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1', CHAT_SIGNIN_OFF: '', CHAT_PREVIEW_KEY: 'k'.repeat(24) }, async () => {
  chat._fetch = async () => new Response('{}', { status: 502 });
  const r = await call({ body: { s: SESS, messages: [{ role: 'user', content: 'hi' }] } });
  assert.strictEqual(r.statusCode, 503); assert.match(r.json().reply, /954/);
  assert.strictEqual((await call({ body: { key: 'k'.repeat(24), messages: [], vehicle: VEH } })).statusCode, 200);
}));

const TOK = 'eyJhbGciOiJIUzI1NiJ9.' + 'x'.repeat(60) + '.sig_' + 'y'.repeat(20);
function staffFetch(seen, prof) { return async (url, init) => { seen.push({ url, auth: init.headers.authorization, apikey: init.headers.apikey }); if (init.headers.authorization !== 'Bearer ' + TOK) return new Response('{"message":"JWT"}', { status: 401 }); return new Response(JSON.stringify(prof), { status: 200 }); }; }
test('staff app Chatbot: a staff login answers with no customer sign-in, even with the chat switched off', withEnv({ CHAT_AI_OFF: '1', CHAT_SIGNIN_OFF: '' }, async () => {
  const seen = []; chat._fetch = staffFetch(seen, { role: 'office', active: true });
  const r = await call({ origin: 'https://extreme-tires-website.vercel.app', body: { staff: TOK, messages: [{ role: 'user', content: 'hi' }], vehicle: VEH } });
  assert.strictEqual(r.statusCode, 200); assert.ok(r.json().reply);
  assert.strictEqual(seen.length, 1); assert.match(seen[0].url, /rest\/v1\/rpc\/my_profile$/); assert.match(seen[0].apikey, /^sb_publishable_/);
  assert.strictEqual((await call({ body: { staff: TOK, messages: [{ role: 'user', content: 'hi' }] } })).statusCode, 200);
  assert.strictEqual(seen.length, 1, 'second message uses the remembered check');
}));
test('staff app Chatbot: bad token, customer, inactive or missing role = 401 staff; service down = 503; junk never reaches Supabase', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1', CHAT_SIGNIN_OFF: '' }, async () => {
  let seen = []; chat._fetch = staffFetch(seen, { role: 'office', active: true });
  const bad = TOK.replace('sig_', 'bad_');
  let r = await call({ body: { staff: bad, messages: [{ role: 'user', content: 'hi' }] } });
  assert.strictEqual(r.statusCode, 401); assert.strictEqual(r.json().error, 'staff');
  for (const junk of ['', 'short', 'not a jwt at all but long enough to pass the length check ok', 42]) {
    const n = seen.length; r = await call({ body: { staff: junk, messages: [{ role: 'user', content: 'hi' }] } });
    assert.strictEqual(r.statusCode, 401); assert.strictEqual(seen.length, n);
  }
  for (const prof of [{ role: 'customer' }, { role: 'office', active: false }, {}, null, { role: 'marketing' }]) {
    chat._reset(); seen = []; chat._fetch = staffFetch(seen, prof);
    assert.strictEqual((await call({ body: { staff: TOK, messages: [{ role: 'user', content: 'hi' }] } })).statusCode, 401);
  }
  chat._reset(); chat._fetch = async () => new Response('{}', { status: 502 });
  r = await call({ body: { staff: TOK, messages: [{ role: 'user', content: 'hi' }] } });
  assert.strictEqual(r.statusCode, 503); assert.strictEqual(r.json().error, 'staff_check');
}));
test('staff mode tells the AI it is talking to a coworker; the customer prompt does not', () => {
  assert.match(chat.systemPrompt({ staff: true, lang: 'en' }), /STAFF MODE/);
  assert.doesNotMatch(chat.systemPrompt({ staff: false, lang: 'en' }), /STAFF MODE/);
  assert.match(chat.systemPrompt({ staff: true, lang: 'en' }), /NO REPAIR ADVICE/);
});

test('AI mode: show_links only shows URLs site_guide returned', withEnv({ CHAT_ENABLED: '1', AI_GATEWAY_API_KEY: 'test' }, async () => {
  let n = 0;
  chat._fetch = async (url, opts) => {
    const b = JSON.parse(opts.body); n++;
    assert.ok(b.tools.some(t => t.function.name === 'site_guide'));
    const msg = n === 1 ? { role: 'assistant', content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'site_guide', arguments: '{"query":"tpms light"}' } }] }
      : n === 2 ? { role: 'assistant', content: '', tool_calls: [{ id: 'b', type: 'function', function: { name: 'show_links', arguments: JSON.stringify({ urls: ['https://extremetires.com/blogs/news/tpms-light-came-on-what-to-do', 'https://evil.example/x'] }) } }] }
      : { role: 'assistant', content: 'That light means a tire is low. Check pressures first.' };
    return { ok: true, json: async () => ({ choices: [{ message: msg }] }) };
  };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'tpms light on' }] } })).json();
  assert.strictEqual(j.mode, 'ai');
  assert.deepStrictEqual(j.links.map(l => l.url), ['https://extremetires.com/blogs/news/tpms-light-came-on-what-to-do']);
}));

test('blank (undrilled) wheels say custom drilled, not BLANK', () => {
  const w = chat.slimWheel({ sku: 'X', name: 'N', size: { diameter: 20, width: 10, boltPattern: 'BLANK', offset: -18 }, price: { display: 1 } }, '');
  assert.strictEqual(w.boltPattern, 'Custom drilled to fit');
});

test('Claude API path: Opus 5.5 at low effort, tools run, results go back, fallback on', withEnv({ CHAT_ENABLED: '1', ANTHROPIC_API_KEY: 'sk-test' }, async () => {
  const seen = [];
  chat._anthropic = { beta: { messages: { create: async (p) => {
    seen.push(JSON.parse(JSON.stringify(p)));
    assert.strictEqual(p.model, 'claude-opus-5-5'); assert.strictEqual(p.output_config.effort, 'low');
    assert.strictEqual(p.temperature, undefined); assert.strictEqual(p.fallbacks, 'default');
    assert.ok(p.tools.some(t => t.name === 'search_wheels' && t.input_schema));
    if (seen.length === 1) return { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't1', name: 'search_wheels', input: { year: 2020, make: 'Ford', model: 'F-150' } }] };
    const res = p.messages[p.messages.length - 1].content[0];
    assert.strictEqual(res.type, 'tool_result'); assert.strictEqual(res.tool_use_id, seen.length === 2 ? 't1' : 't2');
    if (seen.length === 2) { const sku = JSON.parse(res.content).wheels[0].sku; return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'show_wheels', input: { skus: [sku, 'MADE-UP'] } }] }; }
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Here are two good picks.' }] };
  } } } };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'wheels for my truck' }], vehicle: VEH } })).json();
  assert.strictEqual(j.mode, 'ai'); assert.strictEqual(j.reply, 'Here are two good picks.');
  assert.strictEqual(j.cards.length, 1);
  assert.strictEqual(seen[1].messages[1].content[0].type, 'thinking', 'assistant content passed back unchanged');
}));

test('Claude API: answer written beside a tool call is kept when the last turn is empty', withEnv({ CHAT_ENABLED: '1', ANTHROPIC_API_KEY: 'sk-test' }, async () => {
  let n = 0;
  chat._anthropic = { beta: { messages: { create: async () => {
    n++;
    if (n === 1) return { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Our oil change is $49.95, and we are open Saturday 8 to 4.' }, { type: 'tool_use', id: 't1', name: 'site_guide', input: { query: 'oil change' } }] };
    return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }] };
  } } } };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'oil change price and saturday hours?' }] } })).json();
  assert.strictEqual(j.mode, 'ai'); assert.match(j.reply, /\$49\.95/);
}));

test('Claude API error or refusal falls back to guided', withEnv({ CHAT_ENABLED: '1', ANTHROPIC_API_KEY: 'sk-test' }, async () => {
  chat._anthropic = { beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'what fits' }], vehicle: VEH } })).json();
  assert.strictEqual(j.mode, 'guided'); assert.ok(j.cards.length > 0);
}));

test('shared-key proxy: real SDK request goes to the Supabase proxy with the secret and betas in the body', withEnv({ CHAT_ENABLED: '1', CLAUDE_PROXY_SECRET: 'sec', ANTHROPIC_API_KEY: 'ignored' }, async () => {
  const calls = [];
  chat._fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi from proxy' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'leveling kit vs lift kit?' }] } })).json();
  assert.strictEqual(j.mode, 'ai'); assert.strictEqual(j.reply, 'Hi from proxy');
  assert.strictEqual(calls.length, 1);
  assert.match(calls[0].url, /functions\/v1\/claude\?act=proxy$/);
  assert.strictEqual(calls[0].init.headers['x-ai-secret'], 'sec');
  const b = JSON.parse(calls[0].init.body);
  assert.strictEqual(b.model, 'claude-opus-5-5'); assert.deepStrictEqual(b.betas, ['server-side-fallback-2026-07-01']); assert.strictEqual(b.fallbacks, 'default');
  // proxy says off / cap -> guided
  chat._fetch = async () => new Response(JSON.stringify({ error: 'cap' }), { status: 503, headers: { 'content-type': 'application/json' } });
  const g = (await call({ body: { messages: [{ role: 'user', content: 'hi' }] } })).json();
  assert.strictEqual(g.mode, 'guided');
}));

// ---------- live website reading ----------
const HOME = '<html><body><header>MENU STUFF</header><main><h1>Tires and service</h1><p>Full-synthetic oil change $49.95 &amp; up to 5 quarts</p><script>var x=1</script><ul><li>Mon&ndash;Fri 8&#8211;6:30</li></ul></main><footer>FOOT</footer></body></html>';
test('htmlText keeps the visible main text only', () => {
  const t = chat.htmlText(HOME);
  assert.match(t, /oil change \$49\.95 & up to 5 quarts/);
  assert.match(t, /- Mon–Fri 8–6:30/);
  assert.doesNotMatch(t, /MENU STUFF|FOOT|var x/);
});
const readTool = () => chat.TOOLS.find(t => t.name === 'read_page');
const mkCtx = () => ({ seenLinks: new Map(), links: [] });
test('read_page reads the home page live and caches it', withEnv({}, async () => {
  let n = 0;
  chat._pageFetch = async (u) => { n++; assert.strictEqual(u, 'https://extremetires.com/'); return { ok: true, text: async () => HOME }; };
  const a = await readTool().run({ url: 'https://www.extremetires.com' }, mkCtx());
  assert.match(a.text, /\$49\.95/); assert.strictEqual(a.title, 'Extreme Tires home page');
  await readTool().run({ url: 'https://extremetires.com/' }, mkCtx());
  assert.strictEqual(n, 1);
}));
test('read_page refuses other sites and unknown paths, allows guide pages and makes them linkable', withEnv({}, async () => {
  chat._pageFetch = async () => ({ ok: true, text: async () => '<main><p>Check pressure monthly.</p></main>' });
  assert.strictEqual((await readTool().run({ url: 'https://evil.example/' }, mkCtx())).error, 'not_allowed');
  assert.strictEqual((await readTool().run({ url: 'https://extremetires.com/admin' }, mkCtx())).error, 'not_allowed');
  const ctx = mkCtx();
  const r = await readTool().run({ url: 'https://extremetires.com/blogs/news/car-sitting-parked-flat-spots-dry-rot' }, ctx);
  assert.match(r.text, /pressure monthly/);
  assert.ok(ctx.seenLinks.has('https://extremetires.com/blogs/news/car-sitting-parked-flat-spots-dry-rot'));
}));
test('site_guide learns new pages from the Shopify sitemap', withEnv({}, async () => {
  chat._pageFetch = async (u) => {
    if (u.endsWith('/sitemap.xml')) return { ok: true, text: async () => '<sitemapindex><sitemap><loc>https://extremetires.com/sitemap_pages_1.xml?from=1&amp;to=9</loc></sitemap><sitemap><loc>https://extremetires.com/sitemap_products_1.xml</loc></sitemap></sitemapindex>' };
    if (u.includes('sitemap_pages_1')) return { ok: true, text: async () => '<urlset><url><loc>https://extremetires.com/pages/caliper-painting-special</loc></url></urlset>' };
    if (u.endsWith('/pages/caliper-painting-special')) return { ok: true, text: async () => '<main><p>Caliper painting in any color.</p></main>' };
    return { ok: false };
  };
  const ctx = mkCtx();
  const g = await chat.TOOLS.find(t => t.name === 'site_guide').run({ query: 'caliper painting special' }, ctx);
  assert.ok(g.results.some(x => x.url === 'https://extremetires.com/pages/caliper-painting-special'));
  const r = await readTool().run({ url: 'https://extremetires.com/pages/caliper-painting-special' }, ctx);
  assert.match(r.text, /any color/);
}));

test('start_booking opens a prefilled booking form; shop-only services stay at the shop', withEnv({ CHAT_ENABLED: '1', ANTHROPIC_API_KEY: 'sk-test' }, async () => {
  let n = 0;
  chat._anthropic = { beta: { messages: { create: async (p) => {
    n++;
    if (n === 1) { assert.ok(p.tools.some(t => t.name === 'start_booking')); return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'b1', name: 'start_booking', input: { service: 'brake_repair', location: 'mobile', date: '2026-12-15', window: 'morning', notes: 'squeaky brakes' } }] }; }
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'The booking form is below.' }] };
  } } } };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'can I book brakes tuesday morning' }] } })).json();
  assert.deepStrictEqual(j.form, { type: 'book', service: 'brake_repair', location: 'shop', date: '2026-12-15', window: 'morning', notes: 'squeaky brakes' });
  assert.ok(j.actions.includes('book'));
}));

test('guided mode still opens the booking or quote form', withEnv({ CHAT_ENABLED: '1' }, async () => {
  const b = (await call({ body: { messages: [{ role: 'user', content: 'I want to book an appointment' }] } })).json();
  assert.strictEqual(b.mode, 'guided'); assert.strictEqual(b.form.type, 'book');
  const q = (await call({ body: { messages: [{ role: 'user', content: 'can I get a quote on tires' }] } })).json();
  assert.strictEqual(q.form.type, 'quote');
}));

// ---------- Dec 17 2026: "2020 Ford Bronco" (not built that year) and two-pattern bolt strings ----------
test('boltPatterns reads every pattern in a Wheel-Size bolt string', () => {
  assert.deepStrictEqual(chat.boltPatterns('6x139.7 / 6x135'), ['6X139.7', '6X135']);
  assert.deepStrictEqual(chat.boltPatterns('5x114.3'), ['5X114.3']);
  assert.deepStrictEqual(chat.boltPatterns(''), []);
});

test('a year the model was not built: guided reply names the nearby years instead of "no fitment"', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  const H = require('../../lib/wheelpros/handlers'), real = H.vehicle, realSizes = H.sizes;
  H.sizes = async (req, res) => res.end(JSON.stringify({ found: false, factory: null, sizes: [] }));
  H.vehicle = async (req, res) => {   // Bronco listed 1981-1996 and 2021+ (like NHTSA)
    const y = Number(new URL(req.url, 'http://x').searchParams.get('year'));
    res.end(JSON.stringify({ models: y >= 2021 || y <= 1996 ? ['Bronco', 'F-150'] : ['F-150'] }));
  };
  try {
    const j = (await call({ body: { messages: [{ role: 'user', content: '2020' }], vehicle: { year: 2020, make: 'Ford', model: 'Bronco' }, lang: 'en' } })).json();
    assert.match(j.reply, /no 2020 Ford Bronco/);
    assert.match(j.reply, /2021, 2022, 2023/);
    assert.deepStrictEqual(j.cards, []);
    // a model the lists don't know at all is not called "not built"
    const k = (await call({ body: { messages: [{ role: 'user', content: 'what fits?' }], vehicle: { year: 2020, make: 'Ford', model: 'Bronko' }, lang: 'en' } })).json();
    assert.doesNotMatch(k.reply, /wasn't built/);
  } finally { H.vehicle = real; H.sizes = realSizes; }
}));

test('Claude ends with an empty turn after its tools: asked once more, and the words are used', withEnv({ CHAT_ENABLED: '1', ANTHROPIC_API_KEY: 'test' }, async () => {
  let n = 0; const seen = [];
  chat._anthropic = { beta: { messages: { create: async (body) => {
    seen.push(JSON.parse(JSON.stringify(body.messages))); n++;
    if (n === 1) return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'vehicle_fitment', input: { year: 2020, make: 'Ford', model: 'F-150' } }] };
    if (n === 2) return { stop_reason: 'end_turn', content: [] };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Your F-150 uses a 6x135 bolt pattern.' }] };
  } } } };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'bolt pattern?' }], vehicle: VEH } })).json();
  assert.strictEqual(j.mode, 'ai');
  assert.match(j.reply, /6x135/);
  assert.strictEqual(n, 3);
  const last = seen[2][seen[2].length - 1];
  assert.ok(last.content.some(b => b.type === 'text' && /write your short reply/.test(b.text)));
}));

// ---------- Dec 17 2026: fitment expert (full Wheel-Size specs + exact tire/offset math) ----------
test('tire_size_math: metric vs flotation, % change and speedometer', () => {
  const r = chat.toolTireMath({ sizes: ['275/55R20', '35x12.50R20', 'LT285/70R17'] });
  assert.strictEqual(r.sizes[0].diameterIn, 31.91);
  assert.strictEqual(r.sizes[1].diameterIn, 35);
  assert.strictEqual(r.sizes[1].diameterDiffPct, 9.7);
  assert.strictEqual(r.sizes[1].speedoAt60, 65.8);
  assert.strictEqual(r.sizes[2].diameterIn, 32.71);
  assert.strictEqual(chat.toolTireMath({ sizes: ['banana'] }).error, 'bad_size');
});

test('wheel_offset_math: wider + lower offset pokes out', () => {
  const r = chat.toolOffsetMath({ currentWidth: 8, currentOffset: 44, newWidth: 9, newOffset: 0 });
  assert.strictEqual(r.innerChangeMm, -31);      // 12.7 - 44
  assert.strictEqual(r.outerPokeChangeMm, 57);   // 12.7 + 44
  assert.strictEqual(chat.toolOffsetMath({ currentWidth: 8 }).error, 'bad_input');
});

test('rimOf reads Wheel-Size wheel strings', () => {
  assert.deepStrictEqual(chat.rimOf('8Jx17 ET44'), { width: 8, diameter: 17, offset: 44 });
  assert.deepStrictEqual(chat.rimOf('7.5Jx18 ET-12'), { width: 7.5, diameter: 18, offset: -12 });
});

test('fullFit shapes trims, center bore, widths and offset range from the wheel-size function', async () => {
  const old = process.env.WHEEL_SIZE_OFF; delete process.env.WHEEL_SIZE_OFF; chat._reset();
  chat._fetch = async (url) => {
    assert.match(url, /a=fit&year=2021&make=Ford&model=Bronco/);
    return { ok: true, json: async () => ({ ok: true, found: true, hub: '93.1', lug: 'M14 x 1.5 lug nut', bolt: '6x139.7', trims: [
      { trim: 'Badlands', years: '2021-2025', engine: '2.7L V6', bolt: '6x139.7', hub: '93.1', lug: 'M14 x 1.5 lug nut',
        oe: [{ front: { tire: '285/70R17', rim: '8.5Jx17 ET30', psi: 35, load: 116, speed: 'T' }, rear: null }],
        options: [{ front: { tire: '315/70R17', rim: '8.5Jx17 ET30', psi: 35, load: 121, speed: 'Q' }, rear: null }] }] }) };
  };
  try {
    const f = await chat.fullFit({ year: 2021, make: 'Ford', model: 'Bronco' });
    assert.strictEqual(f.centerBore, '93.1');
    assert.deepStrictEqual(f.factoryWheelWidths, [8.5]);
    assert.deepStrictEqual(f.factoryOffsetRange, [30, 30]);
    assert.strictEqual(f.trims[0].factory[0].front.load, 116);
  } finally { chat._fetch = null; if (old === undefined) delete process.env.WHEEL_SIZE_OFF; else process.env.WHEEL_SIZE_OFF = old; }
});

// ---------- Dec 17 2026: 2016 BMW 328i -> Wheel-Size "3 Series" ----------
test('wheelSizeName maps NHTSA names Wheel-Size files differently', () => {
  const V = require('../../lib/wheelpros/vehicles'), w = (a, b) => V.wheelSizeName(a, b).make + ' ' + V.wheelSizeName(a, b).model;
  assert.strictEqual(w('BMW', '328i'), 'BMW 3 Series');
  assert.strictEqual(w('BMW', 'M340i'), 'BMW 3 Series');
  assert.strictEqual(w('BMW', '650i, B6'), 'BMW 6 Series');
  assert.strictEqual(w('BMW', 'M3'), 'BMW M3');
  assert.strictEqual(w('BMW', 'X5'), 'BMW X5');
  assert.strictEqual(w('Mercedes-Benz', 'C300'), 'Mercedes-Benz C-Class');
  assert.strictEqual(w('Mercedes-Benz', 'Sprinter 2500'), 'Mercedes-Benz Sprinter');
  assert.strictEqual(w('Infiniti', 'G37'), 'Infiniti G');
  assert.strictEqual(w('Ford', 'E-350'), 'Ford E-350 Econoline');
  assert.strictEqual(w('Ford', 'F-150'), 'Ford F-150');
  assert.strictEqual(w('Toyota', 'Scion tC'), 'Scion tC');
});

test('fullFit asks Wheel-Size for "3 Series" and keeps the 328i trims', async () => {
  const old = process.env.WHEEL_SIZE_OFF; delete process.env.WHEEL_SIZE_OFF; chat._reset();
  const t = (trim, tire) => ({ trim, years: '2016', engine: '', bolt: '5x120', hub: '72.6', lug: 'M14 x 1.25 lug bolts', oe: [{ front: { tire, rim: '7.5Jx17 ET37' }, rear: null }], options: [] });
  chat._fetch = async (url) => {
    if (/a=models/.test(url)) return { ok: true, json: async () => ({ ok: true, models: [{ name: '3 Series', slug: '3-series', years: ['1977-2027'] }, { name: '4 Series', slug: '4-series', years: ['2014-2026'] }] }) };
    assert.match(url, /model=3\+Series/);
    return { ok: true, json: async () => ({ ok: true, found: true, hub: '72.6', lug: 'M14 x 1.25 lug bolts', trims: [t('328i', '225/50R17'), t('340i', '225/50ZR17'), t('328i xDrive', '225/50R17')] }) };
  };
  try {
    const f = await chat.fullFit({ year: 2016, make: 'BMW', model: '328i' });
    assert.deepStrictEqual(f.trims.map(x => x.trim), ['328i', '328i xDrive']);
    assert.strictEqual(f.centerBore, '72.6');
  } finally { chat._fetch = null; if (old === undefined) delete process.env.WHEEL_SIZE_OFF; else process.env.WHEEL_SIZE_OFF = old; }
});

// ---------- Dec 17 2026: "info for every vehicle" (sweep of every make, model and year on the pick lists) ----------
test('wsMatch picks the Wheel-Size model that covers the year', () => {
  const V = require('../../lib/wheelpros/vehicles');
  const L = [{ name: 'Suburban', years: ['2015-2026'] }, { name: 'Suburban 1500', years: ['1992-2014'] }, { name: 'Suburban 2500', years: ['2000-2013'] },
    { name: 'CX-9', years: ['2007-2022'] }, { name: 'CX-90', years: ['2023-2026'] }, { name: 'CX-5', years: ['2013-2027'] }, { name: 'CX-50', years: ['2022-2026'] },
    { name: 'S6', years: ['2006-2018', '2020-2025'] }, { name: 'S6 e-tron', years: ['2025-2027'] }, { name: 'Discovery 2', years: ['1998-2004'] }, { name: 'Discovery 5', years: ['2017-2026'] },
    { name: 'Discovery Sport', years: ['2014-2026'] }, { name: 'Discovery 1', slug: 'discovery', years: ['1994-1998'] }, { name: 'F-250', years: ['1973-2027'] }, { name: '300M', years: ['1998-2004'] }, { name: 'Grand Cherokee', years: ['1992-2026'] }];
  const m = (w, y) => { const r = V.wsMatch(L, w, y); return r ? r.model + ' ' + r.year : null; };
  assert.strictEqual(m('Suburban', 2008), 'Suburban 1500 2008');
  assert.strictEqual(m('Suburban', 2014), 'Suburban 1500 2014');
  assert.strictEqual(m('Suburban', 2020), 'Suburban 2020');
  assert.strictEqual(m('Suburban', 2027), 'Suburban 2026');        // not published yet: last year's sheet
  assert.strictEqual(m('CX-9', 2023), 'CX-9 2022');                // never the CX-90
  assert.strictEqual(m('CX-9', 2025), null);
  assert.strictEqual(m('CX-50', 2027), 'CX-50 2026');              // never the CX-5
  assert.strictEqual(m('S6', 2019), 'S6 2018');                    // a skipped year: the year before
  assert.strictEqual(m('S6', 2027), null);                         // never the S6 e-tron
  assert.strictEqual(m('Discovery', 2003), 'Discovery 2 2003');
  assert.strictEqual(m('Discovery', 2020), 'Discovery 5 2020');
  assert.strictEqual(m('Discovery', 1996), 'Discovery 1 1996');
  assert.strictEqual(m('Discovery', 2027), 'Discovery 5 2026');
  assert.strictEqual(m('F-250 Super Duty', 2022), 'F-250 2022');
  assert.strictEqual(m('300', 2001), '300M 2001');
  assert.strictEqual(m('Cherokee', 2005), null);                   // never the Grand Cherokee
});

test('wheelSizeName: the names found by the every-vehicle sweep', () => {
  const V = require('../../lib/wheelpros/vehicles'), w = (a, b, y) => { const n = V.wheelSizeName(a, b, y); return n.make + ' ' + n.model; };
  assert.strictEqual(w('Saturn', 'SL2', 1999), 'Saturn S-Series');
  assert.strictEqual(w('Saturn', 'LW300', 2003), 'Saturn L-Series');
  assert.strictEqual(w('Saturn', 'Vue', 2005), 'Saturn Vue');
  assert.strictEqual(w('Oldsmobile', 'Eighty Eight', 1995), 'Oldsmobile 88');
  assert.strictEqual(w('Jaguar', 'XJ8', 2000), 'Jaguar XJ');
  assert.strictEqual(w('Infiniti', 'FX35', 2008), 'Infiniti FX');
  assert.strictEqual(w('Infiniti', 'QX56', 2008), 'Infiniti QX56');
  assert.strictEqual(w('MINI', 'Cooper', 2010), 'MINI Hardtop');
  assert.strictEqual(w('MINI', 'Cooper', 2023), 'MINI Cooper');
  assert.strictEqual(w('Dodge', 'Ram', 2011), 'Ram 1500');
  assert.strictEqual(w('Dodge', 'Ram', 2005), 'Dodge Ram');
  assert.strictEqual(w('Land Rover', '110" WB', 2025), 'Land Rover Defender');
  assert.strictEqual(w('Volkswagen', 'Beetle', 2004), 'Volkswagen New Beetle');
  assert.strictEqual(w('Volkswagen', 'Beetle', 2014), 'Volkswagen Beetle');
  assert.strictEqual(w('Volkswagen', 'GTI', 2019), 'Volkswagen Golf GTI');
  assert.strictEqual(w('Mazda', 'MX-5', 2019), 'Mazda MX-5 Miata');
  assert.strictEqual(w('Toyota', 'Camry Solara', 2005), 'Toyota Solara');
  assert.strictEqual(w('Volvo', 'V60CC', 2020), 'Volvo V60 Cross Country');
  assert.strictEqual(w('Mercedes-Benz', 'EQS-Class SUV', 2024), 'Mercedes-Benz EQS SUV');
  assert.strictEqual(w('Mercedes-Benz', 'ML-Class', 2013), 'Mercedes-Benz M-Class');
});

test('wsResolve: sister brands, alias fallback, unreadable list', async () => {
  const V = require('../../lib/wheelpros/vehicles');
  const lists = { chrysler: [{ name: '300', years: ['2004-2024'] }], dodge: [{ name: 'Intrepid', years: ['1993-2004'] }], volvo: [{ name: 'EX30', years: ['2025-2027'] }] };
  const get = async mk => lists[String(mk).toLowerCase()] || null;
  assert.deepStrictEqual(await V.wsResolve(1998, 'Chrysler', 'Intrepid', get), { make: 'Dodge', model: 'Intrepid', year: 1998, listed: true });
  assert.deepStrictEqual(await V.wsResolve(2026, 'Volvo', 'EX30 CC', get), { make: 'Volvo', model: 'EX30', year: 2026, listed: true });
  assert.strictEqual((await V.wsResolve(1998, 'Chrysler', 'Cirrus', get)).listed, false);
  assert.deepStrictEqual(await V.wsResolve(2016, 'BMW', '328i', get), { make: 'BMW', model: '3 Series', year: 2016, listed: null });   // list down: ask by name
});

test('pick lists drop heavy-truck model codes', () => {
  const V = require('../../lib/wheelpros/vehicles');
  assert.deepStrictEqual(V.displayModels('Ford', ['F-150', 'LTS9000', 'A8513', 'GT', 'E-350', 'F-800', 'Mustang']), ['E-350', 'F-150', 'GT', 'Mustang']);
  assert.deepStrictEqual(V.displayModels('Volvo', ['XC90', 'WHEB', 'S60', 'V60CC', 'NE64']), ['S60', 'V60CC', 'XC90']);
  assert.deepStrictEqual(V.displayModels('GMC', ['Sierra', 'WCA', 'Yukon', 'Hi-Cube']), ['Sierra 1500', 'Sierra 2500 HD', 'Sierra 3500 HD', 'Yukon']);
  assert.deepStrictEqual(V.displayModels('Mitsubishi', ['FE639', 'Outlander', '3000GT']), ['3000GT', 'Outlander']);
});

test('Scion and 2011-2012 Ram pick lists (NHTSA files them under Toyota and Dodge)', async () => {
  const V = require('../../lib/wheelpros/vehicles'); V._reset();
  const fj = async u => ({ Results: /make\/Toyota\//.test(u) && /\/car\?/.test(u) ? [{ Model_Name: 'Camry' }, { Model_Name: 'Scion tC' }, { Model_Name: 'Scion xB' }] : [] });
  assert.deepStrictEqual(await V.models(2012, 'Scion', fj), ['tC', 'xB']);
  assert.deepStrictEqual(await V.models(2011, 'Ram', fj), ['1500', '2500', '3500']);
  V._reset();
});

test('fullFit: a model year Wheel-Size has not published uses the year before and says so', async () => {
  const old = process.env.WHEEL_SIZE_OFF; delete process.env.WHEEL_SIZE_OFF; chat._reset(); require('../../lib/wheelpros/vehicles')._reset();
  const asked = [];
  chat._fetch = async (url) => {
    asked.push(url);
    if (/a=models/.test(url)) return { ok: true, json: async () => ({ ok: true, models: [{ name: 'Suburban', slug: 'suburban', years: ['2015-2026'] }, { name: 'Suburban 1500', slug: 'suburban-1500', years: ['1992-2014'] }] }) };
    return { ok: true, json: async () => ({ ok: true, found: true, hub: '78.1', lug: 'M14 x 1.5 nut', trims: [{ trim: 'LT', years: '2021-2026', bolt: '6x139.7', hub: '78.1', lug: 'M14 x 1.5 nut', oe: [{ front: { tire: '275/60R20', rim: '9Jx20 ET28' }, rear: null }], options: [] }] }) };
  };
  try {
    const f = await chat.fullFit({ year: 2027, make: 'Chevrolet', model: 'Suburban' });
    assert.strictEqual(f.specsFromModelYear, 2026);
    assert.match(asked[asked.length - 1], /year=2026/);
    const g = await chat.fullFit({ year: 2008, make: 'Chevrolet', model: 'Suburban' });
    assert.strictEqual(g.specsFromModelYear, undefined);
    assert.match(asked[asked.length - 1], /model=Suburban\+1500/);
    const n = asked.filter(u => /a=fit/.test(u)).length;
    assert.strictEqual(await chat.fullFit({ year: 2008, make: 'Chevrolet', model: 'Corvair' }), null);   // not on the list: no fitment call
    assert.strictEqual(asked.filter(u => /a=fit/.test(u)).length, n);
  } finally { chat._fetch = null; require('../../lib/wheelpros/vehicles')._reset(); if (old === undefined) delete process.env.WHEEL_SIZE_OFF; else process.env.WHEEL_SIZE_OFF = old; }
});

// ---------- staff tire options (Dec 20 2026: "i need 3 options for 18560r15 tires") ----------
const ATD_ITEMS = [
  { sku: 'A1', brand: 'Ironman', name: 'iMOVE PT PLUS', size: { width: 185, aspectRatio: 60, diameter: 15 }, price: { display: 106.25 }, stock: { status: 'in_stock', label: 'Ready in 1-2 days' } },
  { sku: 'A2', brand: 'Nokian', name: 'Nordman North 9', size: { width: 185, aspectRatio: 60, diameter: 15 }, price: { display: 90 }, stock: { status: 'low', label: 'Ships in 3-5 days' } },
  { sku: 'A3', brand: 'Hankook', name: 'Kinergy PT H737', size: { width: 185, aspectRatio: 60, diameter: 15 }, price: { display: 149.43 }, stock: { status: 'in_stock', label: 'Ready in 1-2 days' } },
  { sku: 'A4', brand: 'Michelin', name: 'Defender2', size: { width: 185, aspectRatio: 60, diameter: 15 }, price: { display: 210 }, stock: { status: 'in_stock', label: 'In stock today' } },
  { sku: 'A5', brand: 'Continental', name: 'VancoFourSeason', size: { width: 185, aspectRatio: 60, diameter: 15 }, price: { display: 150 }, stock: { status: 'in_stock', label: 'In stock today' } },
];
function tireFetch(seen, { shelf = true } = {}) {
  return async (url, init = {}) => {
    seen.push(url);
    if (/rpc\/my_profile/.test(url)) return new Response(JSON.stringify({ role: 'office', active: true }), { status: 200 });
    if (/rpc\/web_tire_price_rule/.test(url)) return new Response('{"upto20":35,"over20":45,"install":25}', { status: 200 });
    if (/rpc\/tire_lookup/.test(url)) {
      assert.strictEqual(init.headers.authorization, 'Bearer ' + TOK, 'shelf lookup uses the staff login');
      assert.strictEqual(JSON.parse(init.body).p_size, '185/60R15');
      return shelf ? new Response(JSON.stringify({ ok: true, stock: [{ brand: 'Zeta', model: 'Verdant', size: '185/60R15', load_speed: '82H', on_hand: 6, price_cents: 7695, item_no: 'ZV18560' }] }), { status: 200 })
        : new Response('{"message":"not allowed"}', { status: 403 });
    }
    if (/tire-public\/search/.test(url)) { assert.match(url, /width=185&aspectRatio=60&diameter=15/); return new Response(JSON.stringify({ items: ATD_ITEMS, atd_env: 'production' }), { status: 200 }); }
    return new Response('{}', { status: 404 });
  };
}
test('parseTireSize reads typed sizes', () => {
  assert.strictEqual(chat.parseTireSize('i need 3 options for 18560r15 tires').text, '185/60R15');
  assert.strictEqual(chat.parseTireSize('LT265/70R17').text, 'LT265/70R17');
  assert.strictEqual(chat.parseTireSize('P225/65-17').text, '225/65R17');
  assert.strictEqual(chat.parseTireSize('hello'), null);
});
test('tire_options is staff only; staff mode has no quote form tool', () => {
  assert.ok(!chat.toolsFor({ staff: false }).some(t => t.name === 'tire_options'));
  assert.ok(chat.toolsFor({ staff: false }).some(t => t.name === 'start_quote'));
  assert.ok(chat.toolsFor({ staff: true }).some(t => t.name === 'tire_options'));
  assert.ok(!chat.toolsFor({ staff: true }).some(t => t.name === 'start_quote'));
});
test('staff tire options (AI): shelf + ATD, Good/Better/Best, prices from the lookups, no winter/van tires, no quote form, reply once', withEnv({ ANTHROPIC_API_KEY: 'sk-test' }, async () => {
  const seen = []; chat._fetch = tireFetch(seen); let n = 0, toolOut = null;
  chat._anthropic = { beta: { messages: { create: async (p) => {
    n++;
    if (n === 1) {
      assert.ok(p.tools.some(t => t.name === 'tire_options')); assert.ok(!p.tools.some(t => t.name === 'start_quote'));
      return { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Pulling 185/60R15 now.' }, { type: 'tool_use', id: 't1', name: 'tire_options', input: { size: '18560r15', qty: 4 } }] };
    }
    toolOut = JSON.parse(p.messages[p.messages.length - 1].content[0].content);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Lead with the Zeta: it is on our shelf, so it goes on today.' }] };
  } } } };
  const r = await call({ origin: 'https://extreme-tires-website.vercel.app', body: { staff: TOK, messages: [{ role: 'user', content: 'i need 3 options for 18560r15 tires' }] } });
  const j = r.json();
  assert.strictEqual(r.statusCode, 200); assert.strictEqual(j.mode, 'ai');
  assert.deepStrictEqual(toolOut.options.map(o => [o.tier, o.brand, o.priceEach, o.from]),
    [['Good', 'Zeta', 76.95, 'our shelf'], ['Better', 'Ironman', 81.25, 'ATD (supplier)'], ['Best', 'Michelin', 185, 'ATD (supplier)']]);
  assert.match(j.reply, /^Lead with the Zeta/); assert.ok(!/Pulling 185/.test(j.reply), 'only the last text is the answer');
  assert.match(j.reply, /\*\*Good: Zeta Verdant\*\* 185\/60R15 82H - \$76\.95 each, \$307\.80 for 4 .*Our shelf: 4\+ on the shelf now, item ZV18560/);
  assert.match(j.reply, /\*\*Best: Michelin Defender2\*\*.*\$185\.00 each.*website price \$210\.00 installed.*Supplier \(ATD\): In stock today/);
  assert.ok(!/Nordman|Vanco/.test(j.reply), 'no winter or van tires');
  assert.ok(!j.actions.includes('quote')); assert.strictEqual(j.form, null);
  assert.ok(!/cost_cents|"cost"/.test(r.body));
}));
test('staff tire options without the AI (guided) still lists real options; shelf blocked = ATD only with a note', withEnv({ CHAT_AI_OFF: '1' }, async () => {
  const seen = []; chat._fetch = tireFetch(seen, { shelf: false });
  const j = (await call({ body: { staff: TOK, messages: [{ role: 'user', content: '4 tires 185/60R15 please' }] } })).json();
  assert.strictEqual(j.mode, 'guided');
  assert.match(j.reply, /185\/60R15, 3 options for 4 tires/);
  assert.match(j.reply, /Good: Ironman/); assert.match(j.reply, /Shelf stock did not load/);
}));
test('customer mode never looks tires up', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  const seen = []; chat._fetch = tireFetch(seen);
  const j = (await call({ body: { messages: [{ role: 'user', content: 'price for 185/60R15' }] } })).json();
  assert.ok(!seen.some(u => /tire_lookup|tire-public/.test(u))); assert.ok(!/each, \$/.test(j.reply));
}));
test('Claude API: text before a tool and after it is not shown twice', withEnv({ CHAT_ENABLED: '1', ANTHROPIC_API_KEY: 'sk-test' }, async () => {
  let n = 0;
  chat._anthropic = { beta: { messages: { create: async () => (++n === 1
    ? { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Same answer.' }, { type: 'tool_use', id: 't1', name: 'site_guide', input: { query: 'oil change' } }] }
    : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Same answer, final.' }] }) } } };
  const j = (await call({ body: { messages: [{ role: 'user', content: 'oil change?' }] } })).json();
  assert.strictEqual(j.reply, 'Same answer, final.');
}));
test('Good/Better/Best: at the same price a shelf tire, then a fast supplier tire, comes first (whatever the input order)', () => {
  const r = (brand, price, fast, source = 'atd') => ({ source, brand, model: 'X', price, fast });
  const rows = [r('Michelin', 100, true), r('Toyo', 150, true), r('Nitto', 160, false), r('Dunlop', 160, true)];
  for (const list of [rows, rows.slice().reverse()]) assert.deepStrictEqual(chat.pickGbb(list).map(x => x.brand), ['Michelin', 'Toyo', 'Dunlop']);
  const shelf = [r('Michelin', 100, true), r('Toyo', 150, true), r('Nitto', 160, true), r('Dunlop', 160, false, 'shop')];
  for (const list of [shelf, shelf.slice().reverse()]) assert.strictEqual(chat.pickGbb(list)[2].brand, 'Dunlop');
});

test('widget: a hidden chat window is really hidden (the X closes it on every page)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../site/chat/et-chat.js'), 'utf8');
  // .etc-win is display:flex, which beats the browser's [hidden] rule unless the widget says so itself
  assert.match(src, /\.etc-win\[hidden\]\{display:none!important\}/);
});

// Dec 25 2026: the chat speaks the website's five languages
test('languages: prompt, guided answers and error lines in Creole, Portuguese and French', withEnv({ CHAT_ENABLED: '1', CHAT_AI_OFF: '1' }, async () => {
  for (const [l, name] of [['ht', 'Haitian Creole'], ['pt', 'Portuguese'], ['fr', 'French'], ['es', 'Spanish'], ['en', 'English'], ['xx', 'English'], ['constructor', 'English']])
    assert.match(chat.systemPrompt({ lang: l, vehicle: null }), new RegExp('the customer picked ' + name + '\\.'));
  const ask = async (lang, content, vehicle) => (await call({ body: { lang, vehicle, messages: [{ role: 'user', content }] } })).json();
  const b = await ask('ht', 'Mwen ta renmen pran yon randevou'); assert.match(b.reply, /non konplè/); assert.strictEqual(b.form.type, 'book');
  const q = await ask('pt', 'Quero um orçamento'); assert.match(q.reply, /nome completo/); assert.strictEqual(q.form.type, 'quote');
  const r = await ask('fr', 'Ma voiture fait un bruit'); assert.match(r.reply, /Nos techniciens/); assert.deepStrictEqual(r.actions, ['call', 'book']);
  const w = await ask('ht', 'Ki jant ki bon pou machin mwen?', VEH); assert.match(w.reply, /jant/); assert.ok(w.cards.length > 0);
  assert.match((await ask('pt', 'xyz')).reply, /Escolha seu veículo/);
}));
test('languages: the widget has every line in all five languages and sends the language to the team', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../site/chat/et-chat.js'), 'utf8');
  const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const { T, MORE } = new Function('PHONE', cut('  var T = {', '  /* The chat opens') + ';return { T: T, MORE: MORE };')('X');
  for (const l of ['es', 'ht', 'pt', 'fr']) {
    assert.deepStrictEqual(Object.keys(T[l]).sort(), Object.keys(T.en).sort(), l);
    assert.strictEqual(T[l].chips.length, 5); assert.deepStrictEqual(Object.keys(T[l].wins), Object.keys(T.en.wins)); assert.deepStrictEqual(Object.keys(T[l].stock), Object.keys(T.en.stock));
    assert.strictEqual(MORE[l].svc.length, (cut('var SVC_FALLBACK', 'var SHOP_ONLY').match(/\["[a-z_]+",/g) || []).length, l);
  }
  assert.strictEqual((src.match(/lang: dbLang\(\)/g) || []).length, 2); assert.strictEqual((src.match(/notes: \(langNote\(\)/g) || []).length, 2);
});
