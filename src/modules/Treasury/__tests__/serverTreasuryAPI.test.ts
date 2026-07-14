import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createTestApp } from '../../../../server/testUtils/createTestApp.js';

describe('Server Authoritative Treasury API', () => {
  let app: unknown, db: unknown, cleanup: (() => void) | undefined;
  let testServer: Server;
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    const testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;
    cleanup = testApp.cleanup;
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = (testServer.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (cleanup) cleanup();
    await new Promise<void>(resolve => {
      if (typeof testServer !== 'undefined' && testServer) testServer.close(() => resolve());
      else resolve();
    });
  });

  it('1. should reject unbalanced ledger entries with 400', async () => {
    const payload = {
      id: 'test-asset-1',
      name: 'Test Asset Unbalanced',
      category: 'Test',
      purchaseDate: '2023-01-01',
      purchaseValue: 10000,
      salvageValue: 0,
      usefulLifeMonths: 12,
      accumulatedDepreciation: 0,
      status: 'active',
      idempotencyKey: 'TEST-UNBALANCED-1',
      newDoc: {
        id: 'DOC-1',
        type: 'asset',
        date: '2023-01-01',
        amount: 10000,
        status: 'مكتمل',
      },
      entries: [
        {
          id: 'L-1',
          account: 'Fixed Assets',
          debit: 10000,
          credit: 0,
          date: '2023-01-01',
          documentRef: 'DOC-1',
        },
        {
          id: 'L-2',
          account: 'Cash',
          debit: 0,
          credit: 9000,
          date: '2023-01-01',
          documentRef: 'DOC-1',
        }, // Unbalanced!
      ],
    };

    const res = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('Unbalanced ledger entries: debits do not equal credits');

    // Ensure nothing was stored
    const asset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get('test-asset-1');
    expect(asset).toBeUndefined();
  });

  it('2. should reject payload where ledger total does not match domain amount', async () => {
    const payload = {
      id: 'test-asset-2',
      name: 'Test Asset Mismatch Amount',
      category: 'Test',
      purchaseDate: '2023-01-01',
      purchaseValue: 10000,
      idempotencyKey: 'TEST-MISMATCH-1',
      newDoc: {
        id: 'DOC-2',
        type: 'asset',
        date: '2023-01-01',
        amount: 5000, // Mismatch!
        status: 'مكتمل',
      },
      entries: [
        {
          id: 'L-3',
          account: 'Fixed Assets',
          debit: 5000,
          credit: 0,
          date: '2023-01-01',
          documentRef: 'DOC-2',
        },
        {
          id: 'L-4',
          account: 'Cash',
          debit: 0,
          credit: 5000,
          date: '2023-01-01',
          documentRef: 'DOC-2',
        },
      ],
    };

    const res = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('Ledger entries sum does not match the record amount');

    // Ensure nothing was stored
    const asset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get('test-asset-2');
    expect(asset).toBeUndefined();
  });

  it('3. should reject payload where newDoc amount does not match domain amount', async () => {
    const payload = {
      id: 'test-asset-3',
      name: 'Test Asset Mismatch Doc',
      category: 'Test',
      purchaseDate: '2023-01-01',
      purchaseValue: 10000,
      idempotencyKey: 'TEST-MISMATCH-DOC',
      newDoc: {
        id: 'DOC-3',
        type: 'asset',
        date: '2023-01-01',
        amount: 8000, // Mismatch!
        status: 'مكتمل',
      },
      entries: [],
    };

    const res = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('Document amount does not match the record amount');

    // Ensure nothing was stored
    const asset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get('test-asset-3');
    expect(asset).toBeUndefined();
  });
});
