// POST/GET /api/chat/  website wheel-fitment chat (see lib/chat/chat.js). Off unless CHAT_ENABLED=1 or the preview key is sent.
module.exports = require('../lib/chat/chat').handler;
