import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ocr-wave3-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;

let app;
let db;
let testServer;
let baseUrl;

const validTinyJpegBase64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x57, 0x33, 0x54, 0x45,
  0x53, 0x54,
]).toString('base64');

describe('OCR Wave 3 - Supplier-Scoped Aliases, Duplicate Invoice Guard & Attachment Audit/Dedup', () => {
  beforeAll(async () => {
    const serverModule = await import('../index.js');
    app = serverModule.default.app;
    db = serverModule.default.db;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });

    db.prepare(
      `INSERT OR IGNORE INTO suppliers (id, name, company, phone, balanceCents)
       VALUES (?, ?, ?, ?, 0)`
    ).run('SUP-W3-1', 'مورد الاختبار الثالث', 'W3 SARL', '0551112233');

    db.prepare(
      `INSERT OR IGNORE INTO products (id, name, barcode, buyPrice, sellPrice, warehouseStock, category)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(9001, 'دقيق ممتاز 25كغ', 'W3-PROD-9001', 1500, 1800, 10, 'مواد غذائية');

    db.prepare(
      `INSERT OR IGNORE INTO supplier_invoices (id, supplierId, purchaseOrderId, date, status, totalAmountCents, paidAmountCents, dueAmountCents, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'INV-W3-EXISTING',
      'SUP-W3-1',
      null,
      '2026-12-01',
      'unpaid',
      500000,
      0,
      500000,
      JSON.stringify({ invoiceNumber: 'FAC-2026/0099', dueDate: '2026-12-31' })
    );
  }, 30000);

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('accepts supplierId on POST /api/ocr/save-alias and returns 404 on unknown product or supplier', async () => {
    const okRes = await fetch(`${baseUrl}/api/ocr/save-alias`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({
        supplierItemName: 'FARINE SUPERIEURE 25KG',
        internalProductId: 9001,
        supplierId: 'SUP-W3-1',
      }),
    });
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody.success).toBe(true);

    const aliasRow = db
      .prepare('SELECT * FROM item_aliases WHERE supplier_item_name = ? AND supplier_id = ?')
      .get('farine superieure 25kg', 'SUP-W3-1');
    expect(aliasRow).toBeTruthy();
    expect(aliasRow.internal_product_id).toBe(9001);

    const badProdRes = await fetch(`${baseUrl}/api/ocr/save-alias`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({
        supplierItemName: 'MISSING ITEM',
        internalProductId: 999999,
      }),
    });
    expect(badProdRes.status).toBe(404);

    const badSupRes = await fetch(`${baseUrl}/api/ocr/save-supplier-alias`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({
        rawSupplierName: 'GHOST SARL',
        internalSupplierId: 'NO-SUCH-SUP',
      }),
    });
    expect(badSupRes.status).toBe(404);
  });

  it('detects duplicate supplier invoices via GET /api/ocr/check-duplicate-invoice', async () => {
    const dupRes = await fetch(
      `${baseUrl}/api/ocr/check-duplicate-invoice?supplierId=SUP-W3-1&invoiceNumber=fac-2026-0099`,
      {
        headers: { 'x-test-role': 'manager' },
      }
    );
    expect(dupRes.status).toBe(200);
    const dupBody = await dupRes.json();
    expect(dupBody.success).toBe(true);
    expect(dupBody.duplicate).toBeTruthy();
    expect(dupBody.duplicate.duplicateInvoiceId).toBe('INV-W3-EXISTING');

    const freshRes = await fetch(
      `${baseUrl}/api/ocr/check-duplicate-invoice?supplierId=SUP-W3-1&invoiceNumber=FAC-2026-9999`,
      {
        headers: { 'x-test-role': 'manager' },
      }
    );
    expect(freshRes.status).toBe(200);
    const freshBody = await freshRes.json();
    expect(freshBody.duplicate).toBeNull();
  });

  it('deduplicates identical attachment uploads and logs OCR_ATTACHMENT_SAVED / DELETED audit events', async () => {
    const payload = {
      entityType: 'supplier_invoice',
      entityId: 'INV-W3-EXISTING',
      imageBase64: `data:image/jpeg;base64,${validTinyJpegBase64}`,
      mimeType: 'image/jpeg',
    };

    const res1 = await fetch(`${baseUrl}/api/ocr/attach-document`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.attachment.id).toBeTruthy();

    const res2 = await fetch(`${baseUrl}/api/ocr/attach-document`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify(payload),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.attachment.id).toBe(body1.attachment.id);
    expect(body2.attachment.deduplicated).toBe(true);

    const savedAudit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'OCR_ATTACHMENT_SAVED' AND entity_id = ?")
      .all('INV-W3-EXISTING');
    expect(savedAudit.length).toBeGreaterThanOrEqual(1);

    const delRes = await fetch(`${baseUrl}/api/ocr/attachments/${body1.attachment.id}`, {
      method: 'DELETE',
      headers: { 'x-test-role': 'admin' },
    });
    expect(delRes.status).toBe(200);

    const delAudit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'OCR_ATTACHMENT_DELETED' AND entity_id = ?")
      .get(body1.attachment.id);
    expect(delAudit).toBeTruthy();
  });
});
