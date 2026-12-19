/**
 * P1-6: separation of duties on money reversals.
 *
 * A reversal moves money backwards: cancelling a sale invoice, or refunding it
 * through a return. Whoever created the original document must not be the one who
 * approves its own reversal — the whole point of the second pair of eyes is that
 * the drawer cannot be rebalanced by the person who filled it.
 *
 * The chosen rule is "manager exempt": users whose role is `manager` or `admin`
 * may reverse a document they created themselves (small shop, one supervisor on
 * duty), everyone else — cashier in particular — must be a different user.
 *
 * The module is pure on purpose: it reads nothing from the database, so it can run
 * before the first write of a money transaction and its rejection leaves no trace.
 */

const SELF_APPROVAL_FORBIDDEN = 'SELF_APPROVAL_FORBIDDEN';
const PRIVILEGED_ROLES = new Set(['manager', 'admin']);

function normalizeUserId(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isInteger(num) ? num : null;
}

/**
 * `actor.role` reaches this layer in more than one shape: the auth middleware builds
 * `{ id, name, permissions }` (server/middleware/auth.js), the JWT payload may carry a
 * bare string, and some callers pass the whole `req.user`. Accept all of them.
 */
function isPrivilegedRole(role) {
  if (!role) return false;
  if (typeof role === 'string') return PRIVILEGED_ROLES.has(role.trim().toLowerCase());
  if (typeof role === 'object') {
    return isPrivilegedRole(role.name ?? role.role_name ?? role.roleName ?? role.slug ?? role.role);
  }
  return false;
}

function isPrivilegedActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  return isPrivilegedRole(actor.role) || isPrivilegedRole(actor);
}

function resolveActorUserId(actor) {
  if (!actor || typeof actor !== 'object') return null;
  return normalizeUserId(actor.id ?? actor.uid ?? null);
}

/**
 * Guard a money reversal against self-approval.
 *
 * Returns `{ allowed, exempt, approverId, creatorId, action }` when the reversal may
 * proceed, and throws an `Error` carrying `status`/`statusCode = 403` and
 * `code = 'SELF_APPROVAL_FORBIDDEN'` when the actor is the user who created the
 * original document and is not privileged.
 *
 * A document with no recorded creator (a legacy row or unknown origin) cannot be
 * verified as belonging to a different user, so non-privileged actors (cashiers)
 * are rejected fail-closed and must ask a manager or admin to approve it.
 */
function assertDistinctApprover({ actor, creatorId, action = 'reversal' } = {}) {
  const approverId = resolveActorUserId(actor);
  const creator = normalizeUserId(creatorId);

  if (isPrivilegedActor(actor)) {
    return { allowed: true, exempt: true, approverId, creatorId: creator, action };
  }

  if (approverId === null || creator === null) {
    const err = new Error(
      `Cannot verify creator of the original document for ${action}. Ask a manager or admin to approve it.`
    );
    err.status = 403;
    err.statusCode = 403;
    err.code = SELF_APPROVAL_FORBIDDEN;
    err.details = {
      approverId,
      creatorId: creator,
      action,
      reason: 'CREATOR_UNKNOWN_SUPERVISOR_REQUIRED',
    };
    throw err;
  }

  if (approverId === creator) {
    const err = new Error(
      `This user created the original document and cannot approve their own ${action}. Ask another user or a manager to perform it.`
    );
    err.status = 403;
    err.statusCode = 403;
    err.code = SELF_APPROVAL_FORBIDDEN;
    err.details = { approverId, creatorId: creator, action };
    throw err;
  }

  return { allowed: true, exempt: false, approverId, creatorId: creator, action };
}

module.exports = {
  SELF_APPROVAL_FORBIDDEN,
  assertDistinctApprover,
  isPrivilegedRole,
  isPrivilegedActor,
  resolveActorUserId,
  normalizeUserId,
};
