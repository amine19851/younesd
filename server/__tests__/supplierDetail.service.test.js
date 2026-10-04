import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { runMigrations } from '../migrate.js';
import { recordInvoiceItems } from '../services/supplierDetail.service.js';

describe('Supplier Detail Service', () => {
  let db;
  let tempDir;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-supplier-detail-'));
    const dbPath = path.join(tempDir, 'test.sqlite');
    db = new Database(dbPath);
    runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });

    // Seed test data
    db.prepare(
      `INSERT INTO suppliers (id, name, balanceCents) VALUES ('s1', 'Test Supplier', 0)`
    ).run();
    db.prepare(
      `
      INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
      VALUES ('inv1', 's1', '2026-09-20', 'pending', 0, 1000, -1000)
    `
    ).run();
  });

  afterAll(() => {
    if (db) db.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('recomputes invoice totalAmountCents/dueAmountCents atomically after adding items', () => {
    // seed: invoice with paidAmountCents = 1000, totalAmountCents = 0 initially
    const result = recordInvoiceItems(db, 'inv1', [
      { productId: 1, productName: 'زيت', quantity: 2, unitPriceCents: 30000, discountCents: 0 },
    ]);

    expect(result.ok).toBe(true);

    const invoice = db
      .prepare('SELECT totalAmountCents, dueAmountCents FROM supplier_invoices WHERE id = ?')
      .get('inv1');
    expect(invoice.totalAmountCents).toBe(60000);
    expect(invoice.dueAmountCents).toBe(60000 - 1000);
  });
});
