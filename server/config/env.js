require('dotenv').config();

function required(name) {
  const val = process.env[name];
  if (!val || String(val).trim() === '') {
    if (name === 'JWT_SECRET' && process.env.NODE_ENV === 'development') {
      return 'dev_secret_key_12345';
    }
    console.error(`\n[FATAL] Missing required environment variable: ${name}`);
    console.error(`Generate a strong value with: openssl rand -hex 32\n`);
    process.exit(1);
  }
  return val;
}

const env = {
  PORT: parseInt(process.env.PORT || '3000', 10),
  JWT_SECRET: required('JWT_SECRET'),
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || null,
  DATABASE_DIR: process.env.DATABASE_DIR || '.',
  ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD || null,
  NODE_ENV: process.env.NODE_ENV || 'development',
};

module.exports = env;
