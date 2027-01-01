import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import process from 'process';

// @ts-expect-error // node types
import serverModule from '../../../../server/index.js';
const { app, db } = serverModule;

describe('AI Bulk Categorize API', () => {
  let testServer: Server;
  let port: number;
  let baseUrl: string;
  let originalEnv: string | undefined;

  beforeAll(async () => {
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = (testServer.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>(resolve => {
      testServer.close(() => resolve());
    });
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

  it('2. should return 503 AI_KEY_MISSING when geminiApiKey is missing in both ENV and DB', async () => {
    originalEnv = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = '';

    db.prepare("DELETE FROM settings WHERE key = 'geminiApiKey'").run();

    const res = await fetch(`${baseUrl}/api/products/bulk-auto-categorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });

    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.code).toBe('AI_KEY_MISSING');
    expect(data.message).toContain('Gemini API key not configured');

    if (originalEnv) {
      process.env.GEMINI_API_KEY = originalEnv;
    }
  });
});
