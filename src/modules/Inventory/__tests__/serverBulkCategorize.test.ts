/* eslint-disable unused-imports/no-unused-vars */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import process from 'process';

describe('AI Bulk Categorize API', () => {
  let app: unknown, db: unknown, cleanup: (() => void) | undefined;
  let testServer: Server;
  let port: number;
  let baseUrl: string;
  let originalEnv: string | undefined;

  beforeAll(async () => {
    const started =
      await require('../../../../server/testUtils/createTestApp.js').startTestServer();
    testServer = started.testServer;
    port = started.port;
    baseUrl = started.baseUrl;
    cleanup = started.cleanup;
    app = started.app;
    db = started.db;
  });

  afterAll(async () => {
    if (cleanup) await cleanup();
  });

  it('1. should not return 500 when geminiApiKey is configured in DB but not in ENV', async () => {
    originalEnv = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = '';

    // Ensure it exists in DB settings
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('geminiApiKey', 'TEST-KEY-FROM-DB')"
    ).run();

    const res = await fetch(`${baseUrl}/api/products/bulk-auto-categorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });

    expect(res.status).not.toBe(500);

    const data = await res.json();
    expect(data.success).toBe(true);

    if (originalEnv) {
      process.env.GEMINI_API_KEY = originalEnv;
    }
  });

  it('2. should return 400 when geminiApiKey is missing in both ENV and DB', async () => {
    originalEnv = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = '';

    db.prepare("DELETE FROM settings WHERE key = 'geminiApiKey'").run();

    const res = await fetch(`${baseUrl}/api/products/bulk-auto-categorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.message).toContain('Gemini API key not configured');

    if (originalEnv) {
      process.env.GEMINI_API_KEY = originalEnv;
    }
  });
});
