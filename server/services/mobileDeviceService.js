const crypto = require('crypto');
const { AUDIT_CHAIN_KEY } = require('../config/env');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { logAudit } = require('./auditService');
const { appendFromActor } = require('./auditLog.service');
const { getOrCreateDbEpoch } = require('./goLiveResetService');

const ALLOWED_DRAFT_STATUSES = new Set(['pending', 'imported', 'dismissed']);
const ALLOWED_PUSH_ENTITY_TYPES = new Set([
  'inventory_count',
  'audit_session',
  'ghost_item',
  'receiving',
  'transfer',
  'product_edit',
  'damage_writeoff',
]);
const ALLOWED_PUSH_ACTIONS = new Set([
  'INSERT',
  'UPDATE',
  'UPSERT',
  'DELETE',
  'OPEN',
  'SUBMIT',
  'CLOSE',
]);
const MAX_FUTURE_SKEW_SEC = 24 * 60 * 60;
const MAX_PUSH_EVENT_PAYLOAD_BYTES = 8 * 1024;
const PAIRING_CODE_TTL_SEC = 5 * 60;
const TOKEN_HASH_PREFIX = 'hmac1:';

const DEVICE_TOKEN_HMAC_KEY = crypto
  .createHmac('sha256', AUDIT_CHAIN_KEY)
  .update('superpos:mobile-device-token-v1')
  .digest('hex');

const SERVER_FINGERPRINT = crypto
  .createHmac('sha256', AUDIT_CHAIN_KEY)
  .update('superpos:server-fingerprint-v1')
  .digest('hex')
  .slice(0, 16);

function getServerFingerprint() {
  return SERVER_FINGERPRINT;
}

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

function hashLegacySha256Token(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function hashDeviceToken(rawToken) {
  const mac = crypto
    .createHmac('sha256', DEVICE_TOKEN_HMAC_KEY)
    .update(String(rawToken))
    .digest('hex');
  return `${TOKEN_HASH_PREFIX}${mac}`;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyDeviceToken(device, req) {
  if (!device || !device.auth_token_hash) {
    return false;
  }
  const rawToken = extractRawDeviceToken(req);
  if (!rawToken) {
    return false;
  }
  const stored = String(device.auth_token_hash);
  if (stored.startsWith(TOKEN_HASH_PREFIX)) {
    return timingSafeEqualStr(hashDeviceToken(rawToken), stored);
  }
  return timingSafeEqualStr(hashLegacySha256Token(rawToken), stored);
}

function resolveDeviceFromRequest(db, req, explicitDeviceId) {
  const headerDevId = String(req.headers?.['x-device-id'] || '').trim();
  const payloadDevId = String(
    explicitDeviceId || req.query?.device_id || req.body?.device_id || req.body?.deviceId || ''
  ).trim();
  if (headerDevId && payloadDevId && headerDevId !== payloadDevId) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_ID_MISMATCH',
      error: 'Header x-device-id does not match request device_id',
    };
  }
  const deviceId = headerDevId || payloadDevId;
  if (!deviceId) {
    return { ok: false, status: 400, code: 'DEVICE_ID_REQUIRED', error: 'device_id is required' };
  }
  const hasTelemetryCols = hasColumn(db, 'mobile_devices', 'revoked_at');
  const selectSql = hasTelemetryCols
    ? `SELECT device_id, device_name, auth_token_hash, is_active, revoked_at, token_rotated_at, last_sync_at, last_ip, created_at
       FROM mobile_devices WHERE device_id = ?`
    : `SELECT device_id, device_name, auth_token_hash, is_active, last_sync_at, created_at
       FROM mobile_devices WHERE device_id = ?`;
  const device = db.prepare(selectSql).get(deviceId);
  if (!device) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_NOT_REGISTERED',
      error: 'Device is not registered',
    };
  }
  const isRevoked =
    Boolean(device.revoked_at) || (device.is_active === 0 && !device.auth_token_hash);
  if (isRevoked) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_REVOKED',
      error: 'Device pairing was revoked; re-pairing required',
    };
  }
  if (device.is_active === 0) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_BLOCKED',
      error: 'Device is blocked by administrator',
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
      is_revoked: false,
      revoked_at: device.revoked_at ?? null,
      token_rotated_at: device.token_rotated_at ?? null,
      last_sync_at: device.last_sync_at ?? null,
      last_ip: device.last_ip ?? null,
      created_at: device.created_at ?? null,
    },
  };
}

function touchDeviceLastSync(
  db,
  deviceId,
  nowSec = Math.floor(Date.now() / 1000),
  ipAddress = null
) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) return;
  try {
    if (ipAddress && hasColumn(db, 'mobile_devices', 'last_ip')) {
      db.prepare('UPDATE mobile_devices SET last_sync_at = ?, last_ip = ? WHERE device_id = ?').run(
        nowSec,
        String(ipAddress).slice(0, 64),
        cleanId
      );
    } else {
      db.prepare('UPDATE mobile_devices SET last_sync_at = ? WHERE device_id = ?').run(
        nowSec,
        cleanId
      );
    }
  } catch {
    // non-fatal telemetry update
  }
}

function generateDefaultDeviceId() {
  return `device-expo-${crypto.randomBytes(3).toString('hex')}`;
}

function upsertDeviceTokenTx(db, { deviceId, deviceName, tokenHash, nowSec, lastIp = null }) {
  if (hasColumn(db, 'mobile_devices', 'revoked_at')) {
    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, revoked_at, token_rotated_at, last_ip, created_at)
       VALUES (?, ?, ?, 1, NULL, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         device_name = excluded.device_name,
         auth_token_hash = excluded.auth_token_hash,
         is_active = 1,
         revoked_at = NULL,
         token_rotated_at = excluded.token_rotated_at,
         last_ip = COALESCE(excluded.last_ip, mobile_devices.last_ip)`
    ).run(deviceId, deviceName, tokenHash, nowSec, lastIp, nowSec);
  } else {
    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         device_name = excluded.device_name,
         auth_token_hash = excluded.auth_token_hash,
         is_active = 1`
    ).run(deviceId, deviceName, tokenHash, nowSec);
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

  db.transaction(() => {
    upsertDeviceTokenTx(db, {
      deviceId: cleanId,
      deviceName: cleanName,
      tokenHash: authTokenHash,
      nowSec,
    });
    appendFromActor(db, {
      actor: actor || 'admin',
      action: 'MOBILE_DEVICE_REGISTERED',
      entityType: 'mobile_device',
      entityId: cleanId,
      ip: ipAddress || null,
      details: { deviceName: cleanName },
    });
  })();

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

function createPairingCode(
  db,
  { deviceId, deviceName, actor, ipAddress, ttlSeconds = PAIRING_CODE_TTL_SEC }
) {
  const cleanId = String(deviceId || '').trim() || generateDefaultDeviceId();
  let cleanName = String(deviceName || '').trim();
  if (!cleanName) {
    const existing = db
      .prepare('SELECT device_name FROM mobile_devices WHERE device_id = ?')
      .get(cleanId);
    cleanName = existing?.device_name || '';
  }
  if (!cleanName) {
    return {
      ok: false,
      status: 400,
      code: 'DEVICE_NAME_REQUIRED',
      error: 'device_name is required',
    };
  }
  if (cleanId.length > 100 || cleanName.length > 120) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_LENGTH',
      error: 'device_id or device_name exceeds maximum length',
    };
  }

  const rawPairingCode = `PAIR-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const codeHash = hashDeviceToken(rawPairingCode);
  const nowSec = Math.floor(Date.now() / 1000);
  const safeTtl = Math.max(
    60,
    Math.min(Math.trunc(Number(ttlSeconds) || PAIRING_CODE_TTL_SEC), 900)
  );
  const expiresAt = nowSec + safeTtl;

  db.transaction(() => {
    db.prepare(
      'UPDATE mobile_pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL'
    ).run(nowSec, cleanId);
    db.prepare(
      `INSERT INTO mobile_pairing_codes (code_hash, device_id, device_name, created_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(codeHash, cleanId, cleanName, actor || 'admin', expiresAt, nowSec);

    appendFromActor(db, {
      actor: actor || 'admin',
      action: 'MOBILE_PAIRING_CODE_CREATED',
      entityType: 'mobile_device',
      entityId: cleanId,
      ip: ipAddress || null,
      details: { deviceName: cleanName, expiresAt },
    });
  })();

  return {
    ok: true,
    pairingCode: rawPairingCode,
    device_id: cleanId,
    device_name: cleanName,
    expiresAt,
    ttlSeconds: safeTtl,
  };
}

function exchangePairingCode(db, { code, deviceId, deviceName, ipAddress }) {
  const cleanCode = String(code || '')
    .trim()
    .toUpperCase();
  if (!cleanCode) {
    return {
      ok: false,
      status: 400,
      code: 'PAIRING_CODE_REQUIRED',
      error: 'Pairing code is required',
    };
  }
  const codeHash = hashDeviceToken(cleanCode);
  const requestedDeviceId = String(deviceId || '').trim();
  const requestedName = String(deviceName || '').trim();
  const nowSec = Math.floor(Date.now() / 1000);

  return db
    .transaction(() => {
      const row = db
        .prepare('SELECT * FROM mobile_pairing_codes WHERE code_hash = ?')
        .get(codeHash);
      if (!row) {
        return {
          ok: false,
          status: 401,
          code: 'INVALID_PAIRING_CODE',
          error: 'Invalid pairing code',
        };
      }
      if (requestedDeviceId && requestedDeviceId !== row.device_id) {
        return {
          ok: false,
          status: 403,
          code: 'DEVICE_ID_MISMATCH',
          error: 'Pairing code does not match device_id',
        };
      }
      if (row.used_at !== null && row.used_at !== undefined) {
        return {
          ok: false,
          status: 409,
          code: 'PAIRING_CODE_ALREADY_USED',
          error: 'Pairing code has already been used',
        };
      }
      if (Number(row.expires_at) < nowSec) {
        return {
          ok: false,
          status: 410,
          code: 'PAIRING_CODE_EXPIRED',
          error: 'Pairing code has expired; generate a new QR on desktop',
        };
      }

      const consume = db
        .prepare(
          'UPDATE mobile_pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL'
        )
        .run(nowSec, codeHash);
      if (consume.changes === 0) {
        return {
          ok: false,
          status: 409,
          code: 'PAIRING_CODE_ALREADY_USED',
          error: 'Pairing code has already been used',
        };
      }

      const finalName = (requestedName || row.device_name || row.device_id).slice(0, 120);
      const rawToken = crypto.randomBytes(24).toString('hex');
      const authTokenHash = hashDeviceToken(rawToken);

      upsertDeviceTokenTx(db, {
        deviceId: row.device_id,
        deviceName: finalName,
        tokenHash: authTokenHash,
        nowSec,
        lastIp: ipAddress ? String(ipAddress).slice(0, 64) : null,
      });

      appendFromActor(db, {
        actor: row.device_id,
        action: 'MOBILE_DEVICE_PAIRED',
        entityType: 'mobile_device',
        entityId: row.device_id,
        ip: ipAddress || null,
        details: { deviceName: finalName },
      });

      return {
        ok: true,
        device_id: row.device_id,
        device_name: finalName,
        token: rawToken,
      };
    })
    .immediate();
}

function listMobileDevices(db) {
  const hasTelemetryCols = hasColumn(db, 'mobile_devices', 'revoked_at');
  const sql = hasTelemetryCols
    ? `SELECT device_id, device_name, auth_token_hash, is_active, revoked_at, token_rotated_at, last_sync_at, last_ip, created_at
       FROM mobile_devices
       ORDER BY COALESCE(last_sync_at, created_at, 0) DESC, device_id ASC`
    : `SELECT device_id, device_name, auth_token_hash, is_active, last_sync_at, created_at
       FROM mobile_devices
       ORDER BY COALESCE(last_sync_at, created_at, 0) DESC, device_id ASC`;
  return db
    .prepare(sql)
    .all()
    .map(row => ({
      device_id: row.device_id,
      device_name: row.device_name,
      is_active: row.is_active === 1 || row.is_active === true,
      is_revoked: Boolean(row.revoked_at) || (row.is_active === 0 && !row.auth_token_hash),
      revoked_at: row.revoked_at ?? null,
      token_rotated_at: row.token_rotated_at ?? null,
      last_sync_at: row.last_sync_at ?? null,
      last_ip: row.last_ip ?? null,
      created_at: row.created_at ?? null,
    }));
}

function updateMobileDevice(db, deviceId, patch, { actor, ipAddress }) {
  const cleanId = String(deviceId || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: 'deviceId is required' };
  }
  const hasTelemetryCols = hasColumn(db, 'mobile_devices', 'revoked_at');
  const selectSql = hasTelemetryCols
    ? 'SELECT device_id, device_name, auth_token_hash, is_active, revoked_at, token_rotated_at, last_sync_at, last_ip, created_at FROM mobile_devices WHERE device_id = ?'
    : 'SELECT device_id, device_name, auth_token_hash, is_active, last_sync_at, created_at FROM mobile_devices WHERE device_id = ?';
  const existing = db.prepare(selectSql).get(cleanId);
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

  const isRevoked =
    Boolean(existing.revoked_at) || (existing.is_active === 0 && !existing.auth_token_hash);
  if (nextActive === 1 && isRevoked) {
    return {
      ok: false,
      status: 409,
      code: 'DEVICE_REVOKED_REPAIR_REQUIRED',
      error: 'Cannot re-activate a revoked device; generate a new pairing code to re-pair.',
    };
  }

  const auditAction = nextActive === 0 ? 'MOBILE_DEVICE_BLOCKED' : 'MOBILE_DEVICE_UPDATED';
  db.transaction(() => {
    db.prepare('UPDATE mobile_devices SET device_name = ?, is_active = ? WHERE device_id = ?').run(
      nextName,
      nextActive,
      cleanId
    );
    appendFromActor(db, {
      actor: actor || 'admin',
      action: auditAction,
      entityType: 'mobile_device',
      entityId: cleanId,
      ip: ipAddress || null,
      details: {
        before: { device_name: existing.device_name, is_active: existing.is_active === 1 },
        after: { device_name: nextName, is_active: nextActive === 1 },
      },
    });
  })();

  logAudit(
    actor || 'admin',
    auditAction,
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
      is_revoked: isRevoked,
      revoked_at: existing.revoked_at ?? null,
      token_rotated_at: existing.token_rotated_at ?? null,
      last_sync_at: existing.last_sync_at ?? null,
      last_ip: existing.last_ip ?? null,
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

  const nowSec = Math.floor(Date.now() / 1000);
  db.transaction(() => {
    if (hasColumn(db, 'mobile_devices', 'revoked_at')) {
      db.prepare(
        'UPDATE mobile_devices SET is_active = 0, auth_token_hash = NULL, revoked_at = ? WHERE device_id = ?'
      ).run(nowSec, cleanId);
    } else {
      db.prepare(
        'UPDATE mobile_devices SET is_active = 0, auth_token_hash = NULL WHERE device_id = ?'
      ).run(cleanId);
    }

    appendFromActor(db, {
      actor: actor || 'admin',
      action: 'MOBILE_DEVICE_REVOKED',
      entityType: 'mobile_device',
      entityId: cleanId,
      ip: ipAddress || null,
      details: { deviceName: existing.device_name, revokedAt: nowSec },
    });
  })();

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
  const rawEventId = ev.event_id ?? ev.id;
  const eventId =
    typeof rawEventId === 'string' ||
    (typeof rawEventId === 'number' && Number.isFinite(rawEventId))
      ? String(rawEventId).trim()
      : '';
  if (!eventId || eventId.length > 128) {
    return {
      ok: false,
      error: 'Each event must include a non-empty event_id (1..128 chars)',
    };
  }
  const entityType = typeof ev.entity_type === 'string' ? ev.entity_type.trim() : '';
  const entityId =
    typeof ev.entity_id === 'string' || typeof ev.entity_id === 'number'
      ? String(ev.entity_id).trim()
      : '';
  const action = typeof ev.action === 'string' ? ev.action.trim().toUpperCase() : '';
  if (!entityType || !entityId || !action) {
    return {
      ok: false,
      error: 'Each event must include non-empty entity_type, entity_id, and action',
    };
  }
  if (!ALLOWED_PUSH_ENTITY_TYPES.has(entityType)) {
    return {
      ok: false,
      error: `Unsupported entity_type "${entityType}"`,
    };
  }
  if (!ALLOWED_PUSH_ACTIONS.has(action)) {
    return {
      ok: false,
      error: `Unsupported action "${action}"`,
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
  if (ev.payload !== undefined) {
    const serializedBytes = Buffer.byteLength(JSON.stringify(ev.payload), 'utf8');
    if (serializedBytes > MAX_PUSH_EVENT_PAYLOAD_BYTES) {
      return {
        ok: false,
        error: `Event payload exceeds ${MAX_PUSH_EVENT_PAYLOAD_BYTES} byte limit`,
      };
    }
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
  } else if (entityType === 'receiving') {
    const items = ev.payload?.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      return { ok: false, error: 'receiving requires non-empty payload.items array (1..200)' };
    }
    const topLoc = ev.payload?.location;
    if (topLoc !== undefined && topLoc !== 'shop' && topLoc !== 'warehouse') {
      return { ok: false, error: 'receiving payload.location must be shop or warehouse' };
    }
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      if (!it || typeof it !== 'object') {
        return { ok: false, error: `receiving item[${idx}] must be an object` };
      }
      if (!it.barcode && !it.rawBarcode && !it.productId && !it.id) {
        return { ok: false, error: `receiving item[${idx}] requires barcode or productId` };
      }
      const qtyVal = Number(it.baseUnitsQty ?? it.qty ?? it.quantity);
      if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
        return { ok: false, error: `receiving item[${idx}] requires positive baseUnitsQty` };
      }
    }
  } else if (entityType === 'transfer') {
    const fromLoc = ev.payload?.fromLocation;
    const toLoc = ev.payload?.toLocation;
    if (
      (fromLoc !== 'shop' && fromLoc !== 'warehouse') ||
      (toLoc !== 'shop' && toLoc !== 'warehouse')
    ) {
      return { ok: false, error: 'transfer requires valid fromLocation and toLocation' };
    }
    if (fromLoc === toLoc) {
      return { ok: false, error: 'transfer requires different fromLocation and toLocation' };
    }
    const reqQty = Number(ev.payload?.requestedQty ?? ev.payload?.baseUnitsQty ?? ev.payload?.qty);
    if (!Number.isFinite(reqQty) || reqQty <= 0) {
      return { ok: false, error: 'transfer requires positive requestedQty' };
    }
  } else if (entityType === 'product_edit') {
    const pSell = ev.payload?.proposedSellPrice;
    const pWholesale = ev.payload?.proposedWholesalePrice;
    const pBarcode =
      typeof ev.payload?.proposedAdditionalBarcode === 'string'
        ? ev.payload.proposedAdditionalBarcode.trim()
        : '';
    const hasValidSell =
      pSell !== undefined && pSell !== null && Number.isFinite(Number(pSell)) && Number(pSell) > 0;
    const hasValidWholesale =
      pWholesale !== undefined &&
      pWholesale !== null &&
      Number.isFinite(Number(pWholesale)) &&
      Number(pWholesale) > 0;
    if (!hasValidSell && !hasValidWholesale && !pBarcode) {
      return {
        ok: false,
        error:
          'product_edit requires proposedSellPrice > 0, proposedWholesalePrice > 0, or proposedAdditionalBarcode',
      };
    }
    if (pBarcode.length > 64) {
      return { ok: false, error: 'proposedAdditionalBarcode exceeds 64 characters' };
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
    'mobileAllowExpectedStock',
    'mobileAllowStockLookup',
    'enableWarehouse',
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
    allowExpectedStock:
      map.mobileAllowExpectedStock === 'true' || map.mobileAllowExpectedStock === '1',
    allowStockLookup: map.mobileAllowStockLookup === 'true' || map.mobileAllowStockLookup === '1',
    enableWarehouse: map.enableWarehouse === 'true' || map.enableWarehouse === '1',
    storeName: typeof map.storeName === 'string' ? map.storeName.trim() : '',
    currency: typeof map.currency === 'string' && map.currency.trim() ? map.currency.trim() : 'DZD',
    wholeDinarsOnly: true,
    dbEpoch: getOrCreateDbEpoch(db),
  };
}

function findExistingOcrDraftByIdempotencyKey(db, idempotencyKey, { maxAgeSec = null } = {}) {
  const cleanKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  if (
    !cleanKey ||
    !hasTable(db, 'pending_ocr_drafts') ||
    !hasColumn(db, 'pending_ocr_drafts', 'idempotency_key')
  ) {
    return null;
  }
  const minCreatedAt =
    typeof maxAgeSec === 'number' && maxAgeSec > 0
      ? Math.floor(Date.now() / 1000) - Math.floor(maxAgeSec)
      : null;
  const row =
    minCreatedAt !== null
      ? db
          .prepare(
            `SELECT id, payload_json, status, created_at
           FROM pending_ocr_drafts
           WHERE idempotency_key = ? AND created_at >= ?
           ORDER BY id DESC
           LIMIT 1`
          )
          .get(cleanKey, minCreatedAt)
      : db
          .prepare(
            `SELECT id, payload_json, status, created_at
           FROM pending_ocr_drafts
           WHERE idempotency_key = ?
           ORDER BY id DESC
           LIMIT 1`
          )
          .get(cleanKey);
  if (!row) return null;
  let payload = {};
  try {
    payload = JSON.parse(row.payload_json || '{}');
  } catch {
    payload = {};
  }
  return { id: Number(row.id), status: row.status, createdAt: row.created_at, payload };
}

function savePendingOcrDraft(
  db,
  { deviceId = null, userId = null, payload, idempotencyKey = null }
) {
  if (!hasTable(db, 'pending_ocr_drafts')) {
    return null;
  }
  const supplierName =
    typeof payload?.meta?.supplierName === 'string' ? payload.meta.supplierName.trim() : '';
  const usedModel = typeof payload?.usedModel === 'string' ? payload.usedModel.trim() : '';
  const productCount = Array.isArray(payload?.products) ? payload.products.length : 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const cleanIdemKey =
    typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim().slice(0, 128)
      : null;

  if (hasColumn(db, 'pending_ocr_drafts', 'idempotency_key')) {
    const info = db
      .prepare(
        `INSERT OR IGNORE INTO pending_ocr_drafts
          (device_id, created_by_user_id, supplier_name, used_model, product_count, payload_json, status, created_at, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      )
      .run(
        deviceId || null,
        userId ?? null,
        supplierName || null,
        usedModel || null,
        productCount,
        JSON.stringify(payload || {}),
        nowSec,
        cleanIdemKey
      );
    if (info.changes === 0 && cleanIdemKey) {
      const existing = findExistingOcrDraftByIdempotencyKey(db, cleanIdemKey);
      if (existing) return existing.id;
    }
    return Number(info.lastInsertRowid);
  }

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
  getServerFingerprint,
  extractRawDeviceToken,
  hashDeviceToken,
  verifyDeviceToken,
  resolveDeviceFromRequest,
  touchDeviceLastSync,
  generateDefaultDeviceId,
  registerMobileDevice,
  createPairingCode,
  exchangePairingCode,
  listMobileDevices,
  updateMobileDevice,
  revokeMobileDevice,
  validatePushEvent,
  getMobileClientConfig,
  findExistingOcrDraftByIdempotencyKey,
  savePendingOcrDraft,
  listPendingOcrDrafts,
  updatePendingOcrDraftStatus,
};
