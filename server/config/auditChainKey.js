const { isTestEnvironment } = require('../lib/isTestEnvironment');
if (!isTestEnvironment()) {
  require('dotenv').config();
}

/**
 * AUDIT_CHAIN_KEY (P1-5 hardening): the HMAC secret behind the sealed audit
 * hash chain (scheme `h1:`). Extracted into its own pure module so standalone
 * offline maintenance scripts (e.g. `server/scripts/run-golive-reset.js`) can
 * enforce `AUDIT_CHAIN_KEY` in production without requiring HTTP-only `JWT_SECRET`.
 */
const DEV_AUDIT_CHAIN_KEY = ['superpos', 'dev-audit-chain', 'not-for-production'].join(':');

function resolveAuditChainKey(rawValue, nodeEnv) {
  const value = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
  if (nodeEnv === 'production') {
    if (!value) {
      return { ok: false, reason: 'missing', key: null };
    }
    if (value.length < 32) {
      return { ok: false, reason: 'too_short', key: null };
    }
    return { ok: true, key: value, fallback: false };
  }
  if (!value) {
    return { ok: true, key: DEV_AUDIT_CHAIN_KEY, fallback: true };
  }
  return { ok: true, key: value, fallback: false };
}

function auditChainKeyOrExit(nodeEnv) {
  const resolved = resolveAuditChainKey(process.env.AUDIT_CHAIN_KEY, nodeEnv);
  if (!resolved.ok) {
    console.error(
      resolved.reason === 'missing'
        ? '\n[FATAL] Missing required environment variable: AUDIT_CHAIN_KEY'
        : '\n[FATAL] AUDIT_CHAIN_KEY must be at least 32 characters in production'
    );
    console.error('Generate a strong value with: openssl rand -hex 32\n');
    process.exit(1);
  }
  if (resolved.fallback && nodeEnv !== 'test') {
    console.warn('\n⚠️  [SECURITY] AUDIT_CHAIN_KEY not set — using the fixed development key.');
    console.warn('   Legacy plain-sha256 audit rows still verify; new rows are keyed.');
    console.warn('   Set AUDIT_CHAIN_KEY (openssl rand -hex 32) for any real deployment.\n');
  }
  return resolved.key;
}

const NODE_ENV = process.env.NODE_ENV || 'development';
const AUDIT_CHAIN_KEY = auditChainKeyOrExit(NODE_ENV);

module.exports = {
  AUDIT_CHAIN_KEY,
  DEV_AUDIT_CHAIN_KEY,
  resolveAuditChainKey,
  auditChainKeyOrExit,
};
