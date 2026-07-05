const { db } = require('../db');
const idem = require('../idempotency').makeIdempotency(db);
module.exports = { idem };
