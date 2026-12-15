const crypto = require('crypto');
const { hasTable } = require('./inventoryAdjustmentLedger');
const { logAudit } = require('./auditService');

const ALLOWED_DRAFT_STATUSES = new Set(['pending', 'imported', 'dismissed']);
const MAX_FUTURE_SKEW_SEC = 24 * 60 * 60;

function extractRawDeviceToken(req) {
  const headerToken = req.headers?.['x-device-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const bodyToken = req.body?.token;
  if (typeof bodyToken === 'string' && bodyToken.trim()) {
    return bodyToken.trim();
  }
  return '';
}

function hashDeviceToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function verifyDeviceToken(device, req) {
  if (!device || !device.auth_token_hash) {
    return false;
  }
  const rawToken = extractRawDeviceToken(req);
  if (!rawToken) {
    return false;
  }
  const hash = hashDeviceToken(rawToken);
  const hashBuf = Buffer.from(hash);
  const storedBuf = Buffer.from(String(device.auth_token_hash));
  if (hashBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(hashBuf, storedBuf);
}

function resolveDeviceFromRequest(db, req, explicitDeviceId) {
  const deviceId = String(
    explicitDeviceId ||
      req.headers?.['x-device-id'] ||
      req.query?.device_id ||
      req.body?.device_id ||
      req.body?.deviceId ||
      ''
  ).trim();
  if (!deviceId) {
    return { ok: false, status: 400, code: 'DEVICE_ID_REQUIRED', error: 'device_id is required' };
  }
  const device = db
    .prepare(
      'SELECT device_id, device_name, auth_token_hash, is_active, last_sync_at, created_at FROM mobile_devices WHERE device_id = ?'
    )
    .get(deviceId);
  if (!device || device.is_active === 0) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_NOT_AUTHORIZED',
      error: 'Device is not registered or is blocked',
    };
  }
  if (!verifyDeviceToken(device, req)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_DEVICE_CREDENTIALS',
      error: 'Invalid or missing device credentials',
    };
  }
  return {
    ok: true,
    device: {
      device_id: device.device_id,
      device_name: device.device_name,
      is_active: device.is_active,
      last_sync_at: device.last_sync_at ?? null,
      created_at: device.created_at ?? null,
    },
  };
}

function touchDeviceLastSync(db, deviceId, nowSec = Math.floor(Date.now() / 1000)) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) return;
  try {
    db.prepare('UPDATE mobile_devices SET last_sync_at = ? WHERE device_id = ?').run(
      nowSec,
      cleanId
    );
  } catch {
    // non-fatal telemetry update
  }
}

function registerMobileDevice(db, { deviceId, deviceName, actor, ipAddress }) {
  const cleanId = String(deviceId || '').trim();
  const cleanName = String(deviceName || '').trim();
  if (!cleanId || !cleanName) {
    return { ok: false, status: 400, error: 'device_id and device_name are required' };
  }
  if (cleanId.length > 100 || cleanName.length > 120) {
    return { ok: false, status: 400, error: 'device_id or device_name exceeds maximum length' };
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  const authTokenHash = hashDeviceToken(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);

  db.prepare(
    `INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(device_id) DO UPDATE SET
       device_name = excluded.device_name,
       auth_token_hash = excluded.auth_token_hash,
       is_active = 1`
  ).run(cleanId, cleanName, authTokenHash, nowSec);

  logAudit(
    actor || 'admin',
    'MOBILE_DEVICE_REGISTERED',
    'mobile_device',
    cleanId,
    { deviceName: cleanName },
    ipAddress || null
  );

  return {
    ok: true,
    device_id: cleanId,
    device_name: cleanName,
    token: rawToken,
  };
}

function listMobileDevices(db) {
  return db
    .prepare(
      `SELECT device_id, device_name, is_active, last_sync_at, created_at
       FROM mobile_devices
       ORDER BY COALESCE(last_sync_at, created_at, 0) DESC, device_id ASC`
    )
    .all()
    .map(row => ({
      device_id: row.device_id,
      device_name: row.device_name,
      is_active: row.is_active === 1 || row.is_active === true,
      last_sync_at: row.last_sync_at ?? null,
      created_at: row.created_at ?? null,
    }));
}

function updateMobileDevice(db, deviceId, patch, { actor, ipAddress }) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: 'deviceId is required' };
  }
  const existing = db
    .prepare(
      'SELECT device_id, device_name, is_active, last_sync_at, created_at FROM mobile_devices WHERE device_id = ?'
    )
    .get(cleanId);
  if (!existing) {
    return { ok: false, status: 404, error: 'Device not found' };
  }

  const nextName =
    typeof patch?.device_name === 'string' && patch.device_name.trim()
      ? patch.device_name.trim().slice(0, 120)
      : existing.device_name;
  const nextActive =
    typeof patch?.is_active === 'boolean'
      ? patch.is_active
        ? 1
        : 0
      : existing.is_active === 1
        ? 1
        : 0;

  db.prepare('UPDATE mobile_devices SET device_name = ?, is_active = ? WHERE device_id = ?').run(
    nextName,
    nextActive,
    cleanId
  );

  logAudit(
    actor || 'admin',
    nextActive === 0 ? 'MOBILE_DEVICE_BLOCKED' : 'MOBILE_DEVICE_UPDATED',
    'mobile_device',
    cleanId,
    {
      before: { device_name: existing.device_name, is_active: existing.is_active === 1 },
      after: { device_name: nextName, is_active: nextActive === 1 },
    },
    ipAddress || null
  );

  return {
    ok: true,
    device: {
      device_id: cleanId,
      device_name: nextName,
      is_active: nextActive === 1,
      last_sync_at: existing.last_sync_at ?? null,
      created_at: existing.created_at ?? null,
    },
  };
}

function revokeMobileDevice(db, deviceId, { actor, ipAddress }) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: 'deviceId is required' };
  }
  const existing = db
    .prepare('SELECT device_id, device_name, is_active FROM mobile_devices WHERE device_id = ?')
    .get(cleanId);
  if (!existing) {
    return { ok: false, status: 404, error: 'Device not found' };
  }

  db.prepare(
    'UPDATE mobile_devices SET is_active = 0, auth_token_hash = NULL WHERE device_id = ?'
  ).run(cleanId);

  logAudit(
    actor || 'admin',
    'MOBILE_DEVICE_REVOKED',
    'mobile_device',
    cleanId,
    { deviceName: existing.device_name },
    ipAddress || null
  );

  return { ok: true, revoked: true, device_id: cleanId };
}

function validatePushEvent(ev, nowSec = Math.floor(Date.now() / 1000)) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
    return { ok: false, error: 'Invalid event entry in payload' };
  }
  const entityType = typeof ev.entity_type === 'string' ? ev.entity_type.trim() : '';
  const entityId =
    typeof ev.entity_id === 'string' || typeof ev.entity_id === 'number'
      ? String(ev.entity_id).trim()
      : '';
  const action = typeof ev.action === 'string' ? ev.action.trim() : '';
  if (!entityType || !entityId || !action) {
    return {
      ok: false,
      error: 'Each event must include non-empty entity_type, entity_id, and action',
    };
  }
  if (entityId.length > 128) {
    return { ok: false, error: 'Event entity_id exceeds maximum length' };
  }
  if (
    ev.payload !== undefined &&
    (ev.payload === null || typeof ev.payload !== 'object' || Array.isArray(ev.payload))
  ) {
    return { ok: false, error: 'Event payload must be a JSON object' };
  }
  if (entityType === 'inventory_count') {
    const rawCounted = ev.payload?.counted;
    const isValidType = typeof rawCounted === 'number' || typeof rawCounted === 'string';
    if (!isValidType || (typeof rawCounted === 'string' && rawCounted.trim() === '')) {
      return { ok: false, error: 'inventory_count requires numeric payload.counted >= 0' };
    }
    const counted = Number(rawCounted);
    if (!Number.isFinite(counted) || counted < 0) {
      return { ok: false, error: 'inventory_count requires numeric payload.counted >= 0' };
    }
  }
  if (ev.created_at !== undefined && ev.created_at !== null && ev.created_at !== '') {
    const parsedTs = Number(ev.created_at);
    if (!Number.isFinite(parsedTs) || parsedTs <= 0) {
      return { ok: false, error: 'Event created_at must be a positive Unix timestamp (seconds)' };
    }
    const normalizedTs = Math.trunc(parsedTs);
    if (normalizedTs > nowSec + MAX_FUTURE_SKEW_SEC) {
      return { ok: false, error: 'Event created_at timestamp is too far in the future' };
    }
  }
  return { ok: true };
}

function getMobileClientConfig(db) {
  const keys = [
    'scaleWeightPrefixes',
    'scalePricePrefixes',
    'scaleValidateChecksum',
    'scalePriceDivisor',
    'storeName',
    'currency',
  ];
  const map = {};
  try {
    const placeholders = keys.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
      .all(...keys);
    for (const r of rows) {
      map[r.key] = r.value;
    }
  } catch {
    // defaults below
  }

  const parsePrefixes = (raw, fallback) => {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    const list = raw
      .split(/[,\s]+/)
      .map(s => s.trim())
      .filter(s => /^\d{2}$/.test(s));
    return list.length > 0 ? list : fallback;
  };

  const rawDivisor = Number(map.scalePriceDivisor);
  const scalePriceDivisor = Number.isFinite(rawDivisor) && rawDivisor > 0 ? rawDivisor : 1;

  return {
    weightPrefixes: parsePrefixes(map.scaleWeightPrefixes, [
      '20',
      '21',
      '24',
      '25',
      '26',
      '27',
      '28',
      '29',
    ]),
    pricePrefixes: parsePrefixes(map.scalePricePrefixes, ['22', '23']),
    validateChecksum: map.scaleValidateChecksum === 'true' || map.scaleValidateChecksum === '1',
    priceDivisor: scalePriceDivisor,
    storeName: typeof map.storeName === 'string' ? map.storeName.trim() : '',
    currency: typeof map.currency === 'string' && map.currency.trim() ? map.currency.trim() : 'DZD',
    wholeDinarsOnly: true,
  };
}

function savePendingOcrDraft(db, { deviceId = null, userId = null, payload }) {
  if (!hasTable(db, 'pending_ocr_drafts')) {
    return null;
  }
  const supplierName =
    typeof payload?.meta?.supplierName === 'string' ? payload.meta.supplierName.trim() : '';
  const usedModel = typeof payload?.usedModel === 'string' ? payload.usedModel.trim() : '';
  const productCount = Array.isArray(payload?.products) ? payload.products.length : 0;
  const nowSec = Math.floor(Date.now() / 1000);

  const info = db
    .prepare(
      `INSERT INTO pending_ocr_drafts
        (device_id, created_by_user_id, supplier_name, used_model, product_count, payload_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .run(
      deviceId || null,
      userId ?? null,
      supplierName || null,
      usedModel || null,
      productCount,
      JSON.stringify(payload || {}),
      nowSec
    );

  return Number(info.lastInsertRowid);
}

function listPendingOcrDrafts(db, status = 'pending') {
  if (!hasTable(db, 'pending_ocr_drafts')) {
    return [];
  }
  const safeStatus = ALLOWED_DRAFT_STATUSES.has(status) ? status : 'pending';
  const rows = db
    .prepare(
      `SELECT d.id, d.device_id, m.device_name, d.supplier_name, d.used_model,
              d.product_count, d.payload_json, d.status, d.created_at, d.processed_at
       FROM pending_ocr_drafts d
       LEFT JOIN mobile_devices m ON m.device_id = d.device_id
       WHERE d.status = ?
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT 50`
    )
    .all(safeStatus);

  return rows.map(r => {
    let payload = null;
    try {
      payload = JSON.parse(r.payload_json || '{}');
    } catch {
      payload = null;
    }
    return {
      id: r.id,
      device_id: r.device_id,
      device_name: r.device_name || null,
      supplier_name: r.supplier_name || '',
      used_model: r.used_model || '',
      product_count: r.product_count || 0,
      status: r.status,
      created_at: r.created_at,
      processed_at: r.processed_at ?? null,
      payload,
    };
  });
}

function updatePendingOcrDraftStatus(db, draftId, nextStatus) {
  if (!hasTable(db, 'pending_ocr_drafts')) {
    return { ok: false, status: 404, error: 'OCR drafts storage unavailable' };
  }
  const id = Number(draftId);
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, status: 400, error: 'Invalid draft id' };
  }
  if (!ALLOWED_DRAFT_STATUSES.has(nextStatus) || nextStatus === 'pending') {
    return { ok: false, status: 400, error: 'Status must be imported or dismissed' };
  }
  const info = db
    .prepare(
      `UPDATE pending_ocr_drafts
       SET status = ?, processed_at = CAST(strftime('%s', 'now') AS INTEGER)
       WHERE id = ? AND status = 'pending'`
    )
    .run(nextStatus, id);

  if (info.changes === 0) {
    const existing = db.prepare('SELECT id, status FROM pending_ocr_drafts WHERE id = ?').get(id);
    if (!existing) {
      return { ok: false, status: 404, error: 'OCR draft not found' };
    }
    return { ok: false, status: 409, error: `Draft is already ${existing.status}` };
  }
  return { ok: true, id, status: nextStatus };
}

module.exports = {
  extractRawDeviceToken,
  hashDeviceToken,
  verifyDeviceToken,
  resolveDeviceFromRequest,
  touchDeviceLastSync,
  registerMobileDevice,
  listMobileDevices,
  updateMobileDevice,
  revokeMobileDevice,
  validatePushEvent,
  getMobileClientConfig,
  savePendingOcrDraft,
  listPendingOcrDrafts,
  updatePendingOcrDraftStatus,
};
