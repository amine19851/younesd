// server/idempotency.js  (the idempotency_keys & processed_ops tables)
function extractIdempotencyKey(req) {
  const headerKey = req?.headers?.['idempotency-key'] || req?.headers?.['x-idempotency-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
  const bodyKey = req?.body?.idempotencyKey;
  if (typeof bodyKey === 'string' && bodyKey.trim()) return bodyKey.trim();
  return null;
}

function makeIdempotency(db) {
  const getKey = db.prepare('SELECT document_id FROM idempotency_keys WHERE key = ?');
  const putKey = db.prepare('INSERT INTO idempotency_keys(key, document_id) VALUES (?,?)');

  const getOp = db.prepare('SELECT result_payload FROM processed_ops WHERE op_id = ?');
  const putOp = db.prepare('INSERT INTO processed_ops(op_id, result_payload) VALUES (?,?)');

  return {
    find: key => getKey.get(key), // before the tx (fast path)
    record: (key, docId) => putKey.run(key, docId), // call INSIDE the transaction

    findOp: key => getOp.get(key),
    recordOp: (key, payload) => putOp.run(key, payload),
  };
}

module.exports = { makeIdempotency, extractIdempotencyKey };
