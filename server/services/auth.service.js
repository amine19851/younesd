const argon2 = require('argon2');
const crypto = require('crypto');
const { revokeUserSessions } = require('./session.service');
const { validateNewPin, isWeakPin } = require('./pinPolicy');
const { hasColumn } = require('./inventoryAdjustmentLedger');

/**
 * @contract Verifies a cashier PIN against the stored argon2 hash.
 * @invariant Never returns a user object for an inactive account.
 * @sideeffect None (pure read + hash comparison).
 */
function loadUserById(db, userId) {
  const selectUsername = hasColumn(db, 'users', 'username') ? 'u.username, ' : '';
  const row = db
    .prepare(
      `SELECT u.id, ${selectUsername}u.full_name, u.pin_hash, u.is_active, u.must_change_credentials, r.id as role_id, r.name as role_name, r.permissions
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?`
    )
    .get(userId);

  if (!row) return null;

  let permissions = [];
  try {
    permissions = JSON.parse(row.permissions);
  } catch {
    permissions = [];
  }

  return {
    id: row.id,
    username: row.username || row.full_name,
    fullName: row.full_name,
    isActive: !!row.is_active,
    mustChangeCredentials: !!row.must_change_credentials,
    pinHash: row.pin_hash,
    role: {
      id: row.role_id,
      name: row.role_name,
      permissions,
    },
  };
}

function isActiveOwnerById(db, userId) {
  if (userId === undefined || userId === null) return { ok: false, code: 'OWNER_INELIGIBLE' };
  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.is_active, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.id = ? AND r.name = 'admin' AND u.is_active = 1`
    )
    .get(userId);
  if (!row) {
    return { ok: false, code: 'OWNER_INELIGIBLE' };
  }
  return { ok: true, owner: { id: row.id, fullName: row.full_name, isActive: true } };
}

function getActiveOwner(db) {
  const owners = db
    .prepare(
      `SELECT u.id, u.full_name, u.is_active, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE r.name = 'admin' AND u.is_active = 1`
    )
    .all();

  if (owners.length === 0) {
    return { ok: false, code: 'NO_ACTIVE_OWNER' };
  }
  if (owners.length > 1) {
    return {
      ok: false,
      code: 'MULTIPLE_OWNERS',
      owners: owners.map(o => ({ id: o.id, fullName: o.full_name })),
    };
  }
  return {
    ok: true,
    owner: { id: owners[0].id, fullName: owners[0].full_name, isActive: true },
  };
}

async function loginWithPin(db, userId, pin) {
  const user = loadUserById(db, userId);

  if (!user) return { ok: false, code: 'USER_NOT_FOUND' };
  if (!user.isActive) return { ok: false, code: 'USER_INACTIVE' };
  if (!user.pinHash || typeof user.pinHash !== 'string' || !user.pinHash.startsWith('$argon2')) {
    return { ok: false, code: 'INVALID_PIN' };
  }

  let valid = false;
  try {
    valid = await argon2.verify(user.pinHash, pin);
  } catch {
    return { ok: false, code: 'INVALID_PIN' };
  }
  if (!valid) return { ok: false, code: 'INVALID_PIN' };

  let mustChangeCredentials = user.mustChangeCredentials;
  if (!mustChangeCredentials && (pin.length < 6 || isWeakPin(pin))) {
    db.prepare('UPDATE users SET must_change_credentials = 1 WHERE id = ?').run(user.id);
    mustChangeCredentials = true;
  }

  return {
    ok: true,
    user: {
      id: user.id,
      fullName: user.fullName,
      mustChangeCredentials,
      role: user.role,
    },
    verifiedPinHash: user.pinHash,
  };
}

function hasPermission(user, permission) {
  if (!user || !user.role || !Array.isArray(user.role.permissions)) return false;
  if (user.role.permissions.includes('*')) return true; // Admin override
  return user.role.permissions.includes(permission);
}

async function changePin(
  db,
  userId,
  currentPin,
  newPin,
  ip = null,
  options = { issueReplacementSession: true }
) {
  const result = await loginWithPin(db, userId, currentPin);
  if (!result.ok) return result;

  const pinValidation = validateNewPin(newPin, currentPin);
  if (!pinValidation.ok) return pinValidation;

  // Carry the EXACT credential snapshot that Argon2 actually verified into the mutation transaction.
  // Do not reread a newer hash as the expected value.
  const expectedPinHash = result.verifiedPinHash;

  const newHash = await argon2.hash(newPin);

  let newSession = null;
  const tx = db.transaction(() => {
    // 1. Re-validate exact credential snapshot inside transaction
    const hasPasswordHash = hasColumn(db, 'users', 'password_hash');
    const selectCols = hasPasswordHash
      ? 'pin_hash, password_hash, must_change_credentials, is_active'
      : 'pin_hash, must_change_credentials, is_active';
    const currentUser = db.prepare(`SELECT ${selectCols} FROM users WHERE id = ?`).get(userId);

    if (!currentUser || !currentUser.is_active || currentUser.pin_hash !== expectedPinHash) {
      throw new Error('STALE_CREDENTIALS');
    }

    // Invalidate default initial password backdoor if set or if must_change_credentials was true
    let shouldClearPassword = false;
    if (hasPasswordHash && currentUser.password_hash) {
      const bcrypt = require('bcryptjs');
      if (
        currentUser.password_hash.startsWith('$2') &&
        (bcrypt.compareSync('admin123', currentUser.password_hash) ||
          currentUser.must_change_credentials === 1)
      ) {
        shouldClearPassword = true;
      }
    }

    const hasTokenVersion = hasColumn(db, 'users', 'token_version');
    let updateSql = 'UPDATE users SET pin_hash = ?';
    if (hasPasswordHash) {
      updateSql += ', password_hash = CASE WHEN ? = 1 THEN NULL ELSE password_hash END';
    }
    updateSql += ', must_change_credentials = 0';
    if (hasTokenVersion) {
      updateSql += ', token_version = COALESCE(token_version, 1) + 1';
    }
    updateSql += ' WHERE id = ? AND is_active = 1';

    const params = [newHash];
    if (hasPasswordHash) {
      params.push(shouldClearPassword ? 1 : 0);
    }
    params.push(userId);

    const updateRes = db.prepare(updateSql).run(...params);

    if (updateRes.changes !== 1) {
      throw new Error('STALE_CREDENTIALS');
    }

    // 2. Invalidate all previous sessions inside the transaction
    revokeUserSessions(db, userId);

    // 3. Issue replacement session atomically inside this transaction if requested
    if (options.issueReplacementSession !== false) {
      const nowIso = new Date().toISOString();
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      db.prepare(
        'INSERT INTO sessions (token, user_id, created_at, expires_at, last_activity_at) VALUES (?, ?, ?, ?, ?)'
      ).run(sessionToken, userId, nowIso, expiresAt, nowIso);
      newSession = { token: sessionToken, expiresAt };
    }

    // 4. Record audit log
    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`user:${userId}`, 'PIN_CHANGED', 'user', String(userId), JSON.stringify({ userId }), ip);
  });

  try {
    tx();
  } catch (err) {
    if (err.message === 'STALE_CREDENTIALS') {
      return { ok: false, code: 'STALE_CREDENTIALS' };
    }
    throw err;
  }

  return { ok: true, session: newSession };
}

async function enrollRecoveryCode(db, userId, currentPin, ip = null) {
  if (typeof currentPin !== 'string' || currentPin.length < 1) {
    return { ok: false, code: 'PIN_REQUIRED' };
  }

  const { checkLoginRateLimit, recordFailedAttempt, clearAttempts } = require('./loginThrottle');

  const throttleCheck = checkLoginRateLimit(db, userId, ip);
  if (!throttleCheck.allowed) {
    return { ok: false, code: 'TOO_MANY_ATTEMPTS', retryAfterMs: throttleCheck.retryAfterMs };
  }

  const pinCheck = await loginWithPin(db, userId, currentPin);
  if (!pinCheck.ok) {
    recordFailedAttempt(db, userId, ip);
    return { ok: false, code: 'INVALID_PIN' };
  }

  clearAttempts(db, userId, ip);

  // Snapshot of credentials actually verified by Argon2
  const verifiedPinHash = pinCheck.verifiedPinHash;

  // Pre-check owner eligibility (supports multi-owner shops by targeting explicit active admin userId)
  const ownerCheck = isActiveOwnerById(db, userId);
  if (!ownerCheck.ok) {
    return { ok: false, code: 'OWNER_INELIGIBLE' };
  }

  // Generate high-entropy 16-byte code in uppercase groups (REC-XXXX-XXXX-XXXX-XXXX)
  const raw = crypto.randomBytes(16).toString('hex').toUpperCase();
  const chunks = raw.match(/.{1,4}/g);
  const recoveryCode = `REC-${chunks.join('-')}`;

  const verifierHash = await argon2.hash(recoveryCode);
  const verifierPayload = JSON.stringify({
    verifier: verifierHash,
    ownerId: userId,
    enrolledAt: new Date().toISOString(),
  });

  try {
    const tx = db.transaction(() => {
      // 1. Re-validate exact credential snapshot verified by Argon2
      const currentUser = db
        .prepare('SELECT pin_hash, is_active FROM users WHERE id = ?')
        .get(userId);

      if (!currentUser || !currentUser.is_active || currentUser.pin_hash !== verifiedPinHash) {
        throw new Error('STALE_CREDENTIALS');
      }

      // 2. Re-check active owner eligibility inside the write transaction
      const liveOwner = isActiveOwnerById(db, userId);
      if (!liveOwner.ok) {
        throw new Error('OWNER_INELIGIBLE');
      }

      // 3. Write new recovery key
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_recovery_key', ?)`
      ).run(verifierPayload);

      // 4. Emit success audit log only on transaction commit
      db.prepare(
        `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        `user:${userId}`,
        'RECOVERY_CODE_ENROLLED',
        'user',
        String(userId),
        JSON.stringify({ userId }),
        ip
      );
    });

    tx();
  } catch (err) {
    if (err.message === 'STALE_CREDENTIALS' || err.message === 'OWNER_INELIGIBLE') {
      return { ok: false, code: err.message };
    }
    throw err;
  }

  return { ok: true, recoveryCode };
}

async function recoverOwnerPin(db, recoveryCode, newPin, ip = null) {
  if (typeof recoveryCode !== 'string' || !/^REC(-[0-9A-F]{4}){4,8}$/i.test(recoveryCode.trim())) {
    return { ok: false, code: 'INVALID_RECOVERY_CODE' };
  }

  const pinValidation = validateNewPin(newPin);
  if (!pinValidation.ok) {
    return pinValidation;
  }

  const settingRow = db
    .prepare(`SELECT value FROM settings WHERE key = 'admin_recovery_key'`)
    .get();

  if (!settingRow || !settingRow.value) {
    return { ok: false, code: 'NO_RECOVERY_ENROLLED' };
  }

  let verifierHash = settingRow.value;
  let boundOwnerId = null;
  try {
    const parsed = JSON.parse(settingRow.value);
    if (parsed && parsed.verifier) {
      verifierHash = parsed.verifier;
      boundOwnerId = parsed.ownerId;
    }
  } catch {
    // Legacy plain string hash
  }

  const resolveRecoveryTargetOwner = () =>
    boundOwnerId != null ? isActiveOwnerById(db, boundOwnerId) : getActiveOwner(db);

  const ownerResult = resolveRecoveryTargetOwner();
  if (!ownerResult.ok) {
    return ownerResult;
  }
  const owner = ownerResult.owner;

  if (boundOwnerId != null && owner.id !== boundOwnerId) {
    return { ok: false, code: 'OWNER_INELIGIBLE' };
  }

  // Capture pre-verification owner credential snapshot to prevent stale writes
  const initialOwner = db
    .prepare('SELECT pin_hash, is_active FROM users WHERE id = ?')
    .get(owner.id);
  const expectedOwnerPinHash = initialOwner ? initialOwner.pin_hash : null;

  const normalizedCode = recoveryCode.trim().toUpperCase();
  const valid = await argon2.verify(verifierHash, normalizedCode);
  if (!valid) {
    return { ok: false, code: 'INVALID_RECOVERY_CODE' };
  }

  const newHash = await argon2.hash(newPin);

  let newSession = null;
  try {
    const tx = db.transaction(() => {
      // 1. Conditionally consume the EXACT verifier value verified
      const deleteRes = db
        .prepare(`DELETE FROM settings WHERE key = 'admin_recovery_key' AND value = ?`)
        .run(settingRow.value);

      if (deleteRes.changes !== 1) {
        throw new Error('RECOVERY_CONFLICT');
      }

      // 2. Verify owner eligibility again inside transaction
      const ownerNow = resolveRecoveryTargetOwner();
      if (!ownerNow.ok || ownerNow.owner.id !== owner.id) {
        throw new Error('OWNER_INELIGIBLE');
      }

      // 3. Verify owner credential state has not drifted (stale-write prevention)
      const currentOwner = db
        .prepare('SELECT pin_hash, is_active FROM users WHERE id = ?')
        .get(owner.id);
      if (
        !currentOwner ||
        !currentOwner.is_active ||
        (expectedOwnerPinHash && currentOwner.pin_hash !== expectedOwnerPinHash)
      ) {
        throw new Error('STALE_CREDENTIALS');
      }

      // 4. Atomically update owner's PIN and invalidate both sessions & JWT token_version
      const recoverSql = hasColumn(db, 'users', 'token_version')
        ? 'UPDATE users SET pin_hash = ?, must_change_credentials = 0, token_version = COALESCE(token_version, 1) + 1 WHERE id = ? AND is_active = 1'
        : 'UPDATE users SET pin_hash = ?, must_change_credentials = 0 WHERE id = ? AND is_active = 1';
      const userUpdate = db.prepare(recoverSql).run(newHash, owner.id);

      if (userUpdate.changes !== 1) {
        throw new Error('OWNER_INELIGIBLE');
      }

      // 5. Invalidate all existing owner sessions
      revokeUserSessions(db, owner.id);

      // 6. Issue replacement session atomically inside this transaction
      const nowIso = new Date().toISOString();
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      db.prepare(
        'INSERT INTO sessions (token, user_id, created_at, expires_at, last_activity_at) VALUES (?, ?, ?, ?, ?)'
      ).run(sessionToken, owner.id, nowIso, expiresAt, nowIso);
      newSession = { token: sessionToken, expiresAt };

      // 7. Clear login throttle for the owner (per-IP, global user key, and IP buckets)
      db.prepare(`DELETE FROM login_attempts WHERE key LIKE ? OR key = ? OR key LIKE ?`).run(
        `u:${owner.id}|%`,
        `user:${owner.id}`,
        `ip:%`
      );

      // 8. Record audit log without sensitive data
      db.prepare(
        `INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        'recovery_code',
        'OWNER_PIN_RECOVERED',
        'user',
        String(owner.id),
        JSON.stringify({ userId: owner.id }),
        ip
      );
    });

    tx();
  } catch (err) {
    if (
      err.message === 'RECOVERY_CONFLICT' ||
      err.message === 'OWNER_INELIGIBLE' ||
      err.message === 'STALE_CREDENTIALS'
    ) {
      return { ok: false, code: err.message };
    }
    throw err;
  }

  return { ok: true, owner, session: newSession };
}

async function verifySupervisorPin(db, pin) {
  if (!pin || typeof pin !== 'string') return { ok: false, code: 'VOID_PIN_REQUIRED' };
  const cleanPin = pin.trim();
  if (!cleanPin) return { ok: false, code: 'VOID_PIN_REQUIRED' };

  const supervisors = db
    .prepare(
      `SELECT u.id, u.full_name, u.pin_hash
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.is_active = 1 AND r.name IN ('admin', 'manager')`
    )
    .all();

  for (const sup of supervisors) {
    if (!sup.pin_hash || !sup.pin_hash.startsWith('$argon2')) continue;
    try {
      const ok = await argon2.verify(sup.pin_hash, cleanPin);
      if (ok) {
        return { ok: true, supervisor: { id: sup.id, fullName: sup.full_name } };
      }
    } catch {
      /* ignore invalid hash format */
    }
  }
  return { ok: false, code: 'INVALID_SUPERVISOR_PIN' };
}

module.exports = {
  loginWithPin,
  hasPermission,
  loadUserById,
  getActiveOwner,
  changePin,
  enrollRecoveryCode,
  recoverOwnerPin,
  verifySupervisorPin,
};
