const { makeIdempotency } = require('../idempotency');
module.exports = function getIdempotency(db) {
  return makeIdempotency(db);
};
