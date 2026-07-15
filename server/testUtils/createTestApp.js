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

async function startTestServer(envOverrides = {}) {
  const testApp = createTestApp(envOverrides);
  return new Promise(resolve => {
    const testServer = testApp.app.listen(0, '127.0.0.1', () => {
      const port = testServer.address().port;
      const baseUrl = `http://127.0.0.1:${port}`;
      const enhancedCleanup = () => {
        if (testApp.cleanup) testApp.cleanup();
        return new Promise(res => {
          if (testServer) testServer.close(() => res());
          else res();
        });
      };
      resolve({ ...testApp, testServer, port, baseUrl, cleanup: enhancedCleanup });
    });
  });
}

module.exports = { createTestApp, startTestServer };
