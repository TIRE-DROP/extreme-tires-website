// GET /api/google-reviews/ -> {ok, reviews:[{author, rating, text, when, url, ...}], url} live from Google (Places API New, max 5). See lib/google/rating.js.
module.exports = (req, res) => require('../lib/google/rating').reviewsHandler(req, res);
