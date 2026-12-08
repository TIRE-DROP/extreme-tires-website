// GET /api/google-rating/ -> {ok, rating, count, url, updatedAt} live from Google (Places API New). See lib/google/rating.js.
module.exports = (req, res) => require('../lib/google/rating').handler(req, res);
