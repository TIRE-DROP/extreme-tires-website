# GET /api/google-rating/

Live Google rating for the Extreme Tires listing (Places API New, Place Details).

Response (200 always):
- Success: `{"ok":true,"rating":4.8,"count":1412,"url":"<Google Maps reviews link>","writeReviewUrl":"...","updatedAt":"ISO"}`
- Failure: `{"ok":false,"reason":"unavailable"|"not_configured"}` — the site then shows "Google reviews" + link, no number.
- If Google fails after a good fetch on the same warm instance, the last live value is returned with `"stale":true`.

Env: `GOOGLE_PLACES_API_KEY` (server-only), optional `GOOGLE_PLACE_ID` (else looked up once by text search and kept in memory).
Caching: `Cache-Control: public, max-age=300, s-maxage=21600, stale-while-revalidate=86400` + 6h in-memory cache, so Google is
called at most ~4x/day per instance. CORS: extremetires.com, extrememobiletires.com (+www), *.myshopify.com, *.shopifypreview.com.
Tests: `node --test tests/google/rating.test.js`

# GET /api/google-reviews/

Up to 5 live Google reviews (Places API New): `{ok, reviews:[{author, rating, text, when, url, ...}], url}`. Code: `lib/google/rating.js`.

# GET /api/review-feed/

Newest Google reviews for the review-text tracking in the ops database (read hourly): `{ok, rating, count, source, reviews:[{author, rating, time, text}]}`.
Cached 50 minutes. Code: `api/review-feed.js`.
