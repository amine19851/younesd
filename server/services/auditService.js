const { db } = require('../db');

/**
 * Log an audit event.
 * @param {string} actor - The user or role performing the action (e.g. 'admin', 'user123')
 * @param {string} action - Action code (e.g. 'RETURN', 'STOCK_ADJUST', 'DISCOUNT_MANUAL')
 * @param {string} entityType - Entity type (e.g. 'document', 'product', 'ledger')
 * @param {string} entityId - Primary key of the affected entity
 * @param {object} details - Any metadata (JSON object) describing the change (e.g. { before: 10, after: 5 })
 * @param {string} ipAddress - (Optional) IP address of the client
 */
function logAudit(actor, action, entityType, entityId, details = {}, ipAddress = null) {
  try {
    db.prepare(
      `
      INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run(
      actor || 'system',
      action,
      entityType,
      entityId || null,
      JSON.stringify(details),
      ipAddress || null
    );
  } catch (err) {
    console.error('[AuditService] Failed to write audit log:', err);
  }
}

module.exports = { logAudit };
