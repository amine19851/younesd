const { isTestEnvironment } = require('../lib/isTestEnvironment');
if (!isTestEnvironment()) {
  require('dotenv').config();
}
const crypto = require('crypto');
const { AUDIT_CHAIN_KEY, DEV_AUDIT_CHAIN_KEY, resolveAuditChainKey } = require('./auditChainKey');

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
  AUDIT_CHAIN_KEY,
};

module.exports = env;
module.exports.resolveAuditChainKey = resolveAuditChainKey;
module.exports.DEV_AUDIT_CHAIN_KEY = DEV_AUDIT_CHAIN_KEY;
module.exports.assertNotVitestInProduction = assertNotVitestInProduction;
