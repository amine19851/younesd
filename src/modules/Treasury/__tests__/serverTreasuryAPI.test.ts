import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// @ts-expect-error // Server module lacks type definitions
import serverModule from '../../../../server/index.js';
const { app, db } = serverModule;

describe('Server Authoritative Treasury API', () => {
  let testServer: Server;
  let port: number;
  let baseUrl: string;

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

  it('4. should create and idempotently delete an expense template via DELETE /api/expense-templates/:id', async () => {
    const templateId = 'tpl-delete-test-1';
    const createRes = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token' },
      body: JSON.stringify({
        id: templateId,
        name: 'قالب تجربة الحذف',
        amount: 2500,
        category: 'خدمات',
        frequency: 'monthly',
        isFixed: true,
        idempotencyKey: 'TEST-TPL-CREATE-1',
      }),
    });
    expect(createRes.status).toBe(200);

    const deleteRes = await fetch(`${baseUrl}/api/expense-templates/${templateId}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-admin-token',
        'Idempotency-Key': 'DEL-TPL-1',
      },
      body: JSON.stringify({ idempotencyKey: 'DEL-TPL-1' }),
    });
    expect(deleteRes.status).toBe(200);
    const deleteJson = await deleteRes.json();
    expect(deleteJson.success).toBe(true);
    expect(deleteJson.deleted).toBe(true);
    expect(deleteJson.deletedId).toBe(templateId);

    const rowAfterDelete = db
      .prepare('SELECT * FROM expense_templates WHERE id = ?')
      .get(templateId);
    expect(rowAfterDelete).toBeUndefined();

    const dupRes = await fetch(`${baseUrl}/api/expense-templates/${templateId}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-admin-token',
        'Idempotency-Key': 'DEL-TPL-1',
      },
    });
    expect(dupRes.status).toBe(200);
    const dupJson = await dupRes.json();
    expect(dupJson.duplicate).toBe(true);
  });
});
