const os = require('os');
const path = require('path');
const fs = require('fs');
const { initDatabase } = require('../db');
const { buildApp } = require('../buildApp');

function createTestApp(envOverrides = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-'));

  // Initialize unique database
  const dbCtx = initDatabase(tempDir);

  // Build the app
  const { app } = buildApp(dbCtx, envOverrides);

  const cleanup = () => {
    try {
      dbCtx.db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {
      console.error('Test cleanup failed:', e);
    }
  };

  return { app, db: dbCtx.db, cleanup, tempDir };
}

module.exports = { createTestApp };
