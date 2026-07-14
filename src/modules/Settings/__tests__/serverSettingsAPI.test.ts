import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';

import type { Server } from 'http';
import type { AddressInfo } from 'net';

import { createTestApp } from '../../../../server/testUtils/createTestApp.js';

describe('Server Settings API - Least Privilege', () => {
  let app: unknown, db: unknown;
  let testServer: Server;
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    const testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;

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
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
  });

  beforeEach(() => {
    db.prepare('DELETE FROM settings').run();
    const insert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
    insert.run('storeName', 'Test Store');
    insert.run('currency', 'USD');
    insert.run('taxPercent', '10');
    insert.run('unknownKey', 'Some Value');
    insert.run('aiUsageCount', '100');
    insert.run('geminiApiKey', 'AIzaSyTestKey...');
    insert.run('openai_api_key', 'sk-TestKey...');
  });

  it('admin gets full settings + _secrets', async () => {
    const res = await fetch(`${baseUrl}/api/settings`, {
      headers: { 'X-Test-Role': 'admin' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const settings = body.settings;
    expect(settings.storeName).toBe('Test Store');
    expect(settings.unknownKey).toBe('Some Value');
    expect(settings._secrets).toBeDefined();
    expect(settings._secrets.geminiApiKey_set).toBe(true);
    expect(settings.geminiApiKey).toBeUndefined();
  });

  it('manager gets full settings + _secrets', async () => {
    const res = await fetch(`${baseUrl}/api/settings`, {
      headers: { 'X-Test-Role': 'manager' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.settings._secrets).toBeDefined();
    expect(body.settings.unknownKey).toBe('Some Value');
  });

  it('cashier gets ONLY the whitelist and NO _secrets', async () => {
    const res = await fetch(`${baseUrl}/api/settings`, {
      headers: { 'X-Test-Role': 'cashier' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const settings = body.settings;
    expect(settings.storeName).toBe('Test Store');
    expect(settings.currency).toBe('USD');

    // Non-public should be omitted
    expect(settings.unknownKey).toBeUndefined();
    expect(settings.aiUsageCount).toBeUndefined();

    // _secrets should be omitted
    expect(settings._secrets).toBeUndefined();

    // Secret VALUES omitted
    expect(settings.geminiApiKey).toBeUndefined();
  });

  it('ai-usage allows admin/manager but blocks cashier', async () => {
    const resAdmin = await fetch(`${baseUrl}/api/settings/ai-usage`, {
      headers: { 'X-Test-Role': 'admin' },
    });
    expect(resAdmin.status).toBe(200);

    const resCashier = await fetch(`${baseUrl}/api/settings/ai-usage`, {
      headers: { 'X-Test-Role': 'cashier' },
    });
    expect(resCashier.status).toBe(403);
  });
});
