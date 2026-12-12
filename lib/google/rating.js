// Live Google rating for Extreme Tires: Places API (New) Place Details -> {ok, rating, count, url, updatedAt}.
// The API key (GOOGLE_PLACES_API_KEY) stays server-side; it is never logged or returned.
// Quota: Vercel CDN cache (s-maxage 6h) + per-instance memory cache (6h) + stale fallback if Google fails.
'use strict';

const TTL_MS = 6 * 3600 * 1000;
const TIMEOUT_MS = 6000;
const CACHE_OK = 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400';
const CACHE_FAIL = 'public, max-age=60, s-maxage=300';
const QUERY = 'Extreme Mobile Tires 7712 W Oakland Park Blvd Sunrise FL 33351';

const FIXED_ORIGINS = ['https://extremetires.com', 'https://www.extremetires.com', 'https://extrememobiletires.com', 'https://www.extrememobiletires.com'];
const PREVIEW = /^https:\/\/([a-z0-9-]+\.)+(myshopify\.com|shopifypreview\.com)$/i;
const originAllowed = o => typeof o === 'string' && (FIXED_ORIGINS.includes(o.replace(/\/+$/, '')) || PREVIEW.test(o.replace(/\/+$/, '')));

let _fetch = (...a) => fetch(...a);
let mem = { data: null, at: 0, placeId: null };
const _setFetch = f => { _fetch = f; };
const _reset = () => { mem = { data: null, at: 0, placeId: null }; };

async function timed(url, opt) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try { return await _fetch(url, { ...opt, signal: ac.signal }); } finally { clearTimeout(t); }
}
async function placeId(key) {
  if (process.env.GOOGLE_PLACE_ID) return process.env.GOOGLE_PLACE_ID;
  if (mem.placeId) return mem.placeId;
  const r = await timed('https://places.googleapis.com/v1/places:searchText', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id' },
    body: JSON.stringify({ textQuery: QUERY }) });
  if (!r.ok) throw new Error('searchText ' + r.status);
  const j = await r.json(); const id = j.places && j.places[0] && j.places[0].id;
  if (!id) throw new Error('place not found');
  return (mem.placeId = id);
}
async function fetchRating(key) {
  const id = await placeId(key);
  const r = await timed('https://places.googleapis.com/v1/places/' + encodeURIComponent(id), {
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'rating,userRatingCount,googleMapsUri,googleMapsLinks' } });
  if (!r.ok) throw new Error('details ' + r.status);
  const p = await r.json();
  const rating = Number(p.rating), count = Number(p.userRatingCount);
  if (!(rating > 0 && rating <= 5) || !(count > 0)) throw new Error('no rating');
  const links = p.googleMapsLinks || {};
  const url = links.reviewsUri || p.googleMapsUri || ('https://www.google.com/maps/place/?q=place_id:' + id);
  return { ok: true, rating: Math.round(rating * 10) / 10, count: Math.round(count), url, writeReviewUrl: links.writeAReviewUri || null, updatedAt: new Date().toISOString() };
}

function send(res, status, body, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', cache);
  res.setHeader('CDN-Cache-Control', cache);
  res.end(JSON.stringify(body));
}

async function handler(req, res, now = Date.now()) {
  const origin = req.headers && req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin.replace(/\/+$/, ''));
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, OPTIONS'); return send(res, 405, { ok: false }, 'no-store'); }
  if (mem.data && now - mem.at < TTL_MS) return send(res, 200, mem.data, CACHE_OK);
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return send(res, 200, { ok: false, reason: 'not_configured' }, CACHE_FAIL);
  try {
    const data = await fetchRating(key);
    mem.data = data; mem.at = now;
    return send(res, 200, data, CACHE_OK);
  } catch (e) {
    console.error('google-rating', String(e && e.message || e).replace(key, '[key]'));
    if (mem.data) return send(res, 200, { ...mem.data, stale: true }, CACHE_FAIL); // last good live value, never a hardcoded one
    return send(res, 200, { ok: false, reason: 'unavailable' }, CACHE_FAIL);
  }
}

// ---- Reviews: GET /api/google-reviews/ -> {ok, reviews:[...], url, updatedAt}
// Google's own pick of up to 5 reviews, shown as-is: no star filter, no edits (never invent or cherry-pick quotes).
// Separate call + cache so the cheap rating call stays on its own SKU. Attribution fields are required by Google's policy.
let memR = { data: null, at: 0 };
const _resetReviews = () => { memR = { data: null, at: 0 }; };
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const httpsOnly = v => (typeof v === 'string' && /^https:\/\//i.test(v) ? v : null);
async function fetchReviews(key) {
  const id = await placeId(key);
  const r = await timed('https://places.googleapis.com/v1/places/' + encodeURIComponent(id), {
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'reviews,googleMapsUri,googleMapsLinks' } });
  if (!r.ok) throw new Error('reviews ' + r.status);
  const p = await r.json();
  const reviews = (Array.isArray(p.reviews) ? p.reviews : []).map(v => {
    const t = v.originalText || v.text || {}; const a = v.authorAttribution || {};
    return { author: str(a.displayName, 80) || 'Google user', authorUrl: httpsOnly(a.uri), photo: httpsOnly(a.photoUri),
      rating: Math.max(0, Math.min(5, Math.round(Number(v.rating) || 0))), text: str(t.text, 1200), lang: str(t.languageCode, 10) || null,
      when: str(v.relativePublishTimeDescription, 40), publishTime: str(v.publishTime, 40) || null, url: httpsOnly(v.googleMapsUri) };
  }).filter(v => v.text && v.rating > 0);
  if (!reviews.length) throw new Error('no reviews');
  const links = p.googleMapsLinks || {};
  return { ok: true, source: 'google', reviews, url: links.reviewsUri || p.googleMapsUri || null, writeReviewUrl: links.writeAReviewUri || null, updatedAt: new Date().toISOString() };
}
async function reviewsHandler(req, res, now = Date.now()) {
  const origin = req.headers && req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin.replace(/\/+$/, ''));
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, OPTIONS'); return send(res, 405, { ok: false }, 'no-store'); }
  if (memR.data && now - memR.at < TTL_MS) return send(res, 200, memR.data, CACHE_OK);
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return send(res, 200, { ok: false, reason: 'not_configured' }, CACHE_FAIL);
  try {
    const data = await fetchReviews(key);
    memR.data = data; memR.at = now;
    return send(res, 200, data, CACHE_OK);
  } catch (e) {
    console.error('google-reviews', String(e && e.message || e).replace(key, '[key]'));
    if (memR.data) return send(res, 200, { ...memR.data, stale: true }, CACHE_FAIL);
    return send(res, 200, { ok: false, reason: 'unavailable' }, CACHE_FAIL);
  }
}

module.exports = { handler, reviewsHandler, originAllowed, _setFetch, _reset, _resetReviews, TTL_MS };
