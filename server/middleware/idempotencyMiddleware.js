const { db } = require('../db');

function requireIdempotency(req, res, next) {
  const key = req.headers['idempotency-key'];

  if (!key || key.trim() === '') {
    return res.status(400).json({
      error: 'VIOLATION Rule#5: Missing required Idempotency-Key header.',
    });
  }

  try {
    const existing = db
      .prepare('SELECT response_snapshot FROM idempotency_log WHERE idempotency_key = ?')
      .get(key);

    if (existing) {
      // Replay cached response
      return res.status(200).json({
        idempotent: true,
        cached: true,
        data: JSON.parse(existing.response_snapshot),
      });
    }

    // Attach key to locals
    res.locals.idempotencyKey = key;
    res.locals.endpoint = req.path;
    next();
  } catch (err) {
    return res
      .status(500)
      .json({ error: 'Database error in idempotency check', details: err.message });
  }
}

function sealIdempotencyKey(res, userId, responseData) {
  const key = res.locals.idempotencyKey;
  if (!key) return; // Middleware not applied

  try {
    db.prepare(
      `
      INSERT INTO idempotency_log (idempotency_key, endpoint, user_id, response_snapshot)
      VALUES (?, ?, ?, ?)
    `
    ).run(key, res.locals.endpoint, userId, JSON.stringify(responseData));
  } catch (err) {
    console.error('Failed to seal idempotency key:', err.message);
  }
}

module.exports = {
  requireIdempotency,
  sealIdempotencyKey,
};
