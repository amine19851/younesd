const argon2 = require('argon2');

/**
 * @contract Verifies a cashier PIN against the stored argon2 hash.
 * @invariant Never returns a user object for an inactive account.
 * @sideeffect None (pure read + hash comparison).
 */
async function loginWithPin(db, userId, pin) {
  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.pin_hash, u.is_active, r.id as role_id, r.name as role_name, r.permissions
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?`
    )
    .get(userId);

  if (!row) return { ok: false, code: 'USER_NOT_FOUND' };
  if (!row.is_active) return { ok: false, code: 'USER_INACTIVE' };

  const valid = await argon2.verify(row.pin_hash, pin);
  if (!valid) return { ok: false, code: 'INVALID_PIN' };

  let permissions = [];
  try {
    permissions = JSON.parse(row.permissions);
  } catch {
    permissions = [];
  }

  return {
    ok: true,
    user: {
      id: row.id,
      fullName: row.full_name,
      role: {
        id: row.role_id,
        name: row.role_name,
        permissions,
      },
    },
  };
}

function hasPermission(user, permission) {
  if (!user || !user.role || !Array.isArray(user.role.permissions)) return false;
  if (user.role.permissions.includes('*')) return true; // Admin override
  return user.role.permissions.includes(permission);
}

module.exports = {
  loginWithPin,
  hasPermission,
};
