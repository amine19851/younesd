const path = require('path');
const fs = require('fs');
const os = require('node:os');
const { isTestEnvironment } = require('../lib/isTestEnvironment');

const isTest = isTestEnvironment();
const dataDir = process.env.DATABASE_DIR
  ? path.resolve(process.env.DATABASE_DIR)
  : path.resolve(__dirname, '..');

const dbDir = dataDir;
const backupsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_backups')
  : path.join(dataDir, 'backups');
const logsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_logs')
  : process.env.LOGS_DIR
    ? path.resolve(process.env.LOGS_DIR)
    : path.join(dataDir, 'logs');
const uploadsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_uploads')
  : process.env.DATABASE_DIR
    ? path.join(dataDir, 'uploads')
    : path.resolve(__dirname, '../../public/uploads');

// Ensure runtime directories exist safely
[backupsDir, logsDir, uploadsDir].forEach(dir => {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  } catch (err) {
    // In restricted environments, log warning without throwing unhandled exception
    console.warn(`[paths] Unable to create directory ${dir}: ${err.message}`);
  }
});

module.exports = {
  isTest,
  dataDir,
  dbDir,
  backupsDir,
  logsDir,
  uploadsDir,
};
