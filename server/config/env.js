const { isTestEnvironment } = require('../lib/isTestEnvironment');
if (!isTestEnvironment()) {
  require('dotenv').config();
}
const crypto = require('crypto');

function required(name) {
  const val = process.env[name];
  if (!val || String(val).trim() === '') {
    if (name === 'JWT_SECRET' && (process.env.NODE_ENV === 'development' || isTestEnvironment())) {
      const generated = crypto.randomBytes(32).toString('hex');
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          '\n⚠️  [SECURITY] JWT_SECRET not set — auto-generated a random secret for this session.'
        );
        console.warn(
          '   This secret changes on every restart. Set JWT_SECRET in .env for persistent sessions.'
        );
        console.warn('   Generate one with: openssl rand -hex 32\n');
      }
      return generated;
    }
    console.error(`\n[FATAL] Missing required environment variable: ${name}`);
    console.error(`Generate a strong value with: openssl rand -hex 32\n`);
    process.exit(1);
  }
  return val;
}

/**
 * AUDIT_CHAIN_KEY (P1-5 hardening): the HMAC secret behind the sealed audit
 * hash chain (scheme `h1:`). The key never enters the database, never gets
 * logged and never appears in a payload. Pure resolver so tests can assert
 * the rules without touching process.env.
 */
// Fixed development/test fallback so the suite stays deterministic without a
// new secret in the test setup file. Built from readable parts: it is a
// documented placeholder, never a real production secret.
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

function assertNotVitestInProduction(nodeEnv, vitestEnv) {
  if (nodeEnv === 'production' && vitestEnv) {
    return { ok: false, reason: 'VITEST_IN_PRODUCTION' };
  }
  return { ok: true };
}

const vitestProdCheck = assertNotVitestInProduction(
  process.env.NODE_ENV || 'development',
  process.env.VITEST
);
if (!vitestProdCheck.ok) {
  console.error(
    '\n[FATAL] Refusing to start in production with VITEST environment variable set.\n'
  );
  process.exit(1);
}

const env = {
  PORT: parseInt(process.env.PORT || '3000', 10),
  JWT_SECRET: required('JWT_SECRET'),
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || null,
  DATABASE_DIR: process.env.DATABASE_DIR || '.',
  ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD || null,
  NODE_ENV: process.env.NODE_ENV || 'development',
};

env.AUDIT_CHAIN_KEY = auditChainKeyOrExit(env.NODE_ENV);

module.exports = env;
module.exports.resolveAuditChainKey = resolveAuditChainKey;
module.exports.DEV_AUDIT_CHAIN_KEY = DEV_AUDIT_CHAIN_KEY;
module.exports.assertNotVitestInProduction = assertNotVitestInProduction;
