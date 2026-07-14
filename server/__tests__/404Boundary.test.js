import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestApp } from '../testUtils/createTestApp.js';

describe('JSON 404 Boundary', () => {
  let app, db, cleanup, baseUrl, testServer;

  beforeAll(async () => {
    const testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;
    cleanup = testApp.cleanup;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (cleanup) cleanup();
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
  });

  it('returns application/json for unknown routes', async () => {
    const res = await fetch(`${baseUrl}/api/some-non-existent-route`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json();
    expect(body.error).toBe('Endpoint not found');
  });
});
