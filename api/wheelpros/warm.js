// Vercel Cron (every 10 min): keeps the first wheel and tire pages in the CDN cache so shoppers never wait on Wheel Pros.
// It asks for the exact URLs the extremetires.com finder asks for on page load (same params, same order, Origin header, because
// the cache varies on Origin). Reads only public data; changes nothing. Optional CRON_SECRET: Vercel sends it as a Bearer token.
'use strict';
const BASE = (process.env.WARM_BASE || 'https://extreme-tires-website.vercel.app/api/wheelpros').replace(/\/+$/, '');
const ORIGIN = 'https://extremetires.com';
// et-finder.js params(): {type, page, pageSize:24, catalog:1 (wheels with no vehicle)}; first view = pages 1-3 (50 cards)
const PATHS = [1, 2, 3].map(p => '/search/?type=wheel&page=' + p + '&pageSize=24&catalog=1')
  .concat([1, 2, 3].map(p => '/search/?type=tire&page=' + p + '&pageSize=24'));

async function warmOne(path) {
  const t = Date.now(), ac = new AbortController(), timer = setTimeout(() => ac.abort(), 25000);
  try {
    const r = await fetch(BASE + path, { headers: { Origin: ORIGIN, Accept: 'application/json', 'User-Agent': 'et-cache-warm' }, signal: ac.signal });
    await r.arrayBuffer();
    return { path, status: r.status, ms: Date.now() - t, cache: r.headers.get('x-vercel-cache') || '-' };
  } catch (e) { return { path, status: 0, ms: Date.now() - t, error: ac.signal.aborted ? 'timeout' : 'fetch_failed' }; }
  finally { clearTimeout(timer); }
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && (req.headers.authorization || '') !== 'Bearer ' + secret) { res.statusCode = 401; res.setHeader('Cache-Control', 'no-store'); return res.end('{"error":"unauthorized"}'); }
  const out = await Promise.all(PATHS.map(warmOne));
  console.log('wheelpros warm ' + out.map(o => o.status + '/' + o.ms + 'ms/' + (o.cache || o.error)).join(' '));
  res.statusCode = 200; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ warmed: out }));
};
module.exports.PATHS = PATHS;
