const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Wave IMP-W2: Bulk Suppliers Import, Opening Balance GL, Migration 0059 & Payment Parity', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'cashier', '["pos.sell"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'imp2_admin', 'مدير الاستيراد W2', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare("DELETE FROM import_batches WHERE batch_id LIKE 'IMP2-%'").run();
    db.prepare(
      "DELETE FROM audit_logs WHERE action IN ('IMPORT_SUPPLIERS') AND details LIKE '%IMP2-%'"
    ).run();
    db.prepare(
      "DELETE FROM ledger WHERE documentRef IN (SELECT id FROM documents WHERE id LIKE 'DOC-SOPN-%' AND metadata LIKE '%IMP2-%')"
    ).run();
    db.prepare(
      "DELETE FROM documents WHERE id LIKE 'DOC-SOPN-%' AND metadata LIKE '%IMP2-%'"
    ).run();
    db.prepare("DELETE FROM suppliers WHERE import_batch_id LIKE 'IMP2-%'").run();
  });

  it('migration 0059 extends import_batches CHECK constraint for suppliers and adds suppliers.import_batch_id column', () => {
    const tableSql = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'import_batches'")
      .get().sql;
    expect(tableSql).toContain("'suppliers'");

    const supCols = db
      .prepare('PRAGMA table_info(suppliers)')
      .all()
      .map(c => c.name);
    expect(supCols).toContain('import_batch_id');
  });

  it('rejects cashier with HTTP 403 on POST /api/import/suppliers', async () => {
    const res = await request(app)
      .post('/api/import/suppliers')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({
        importBatchId: 'IMP2-FORBID-1',
        suppliers: [{ row: 2, name: 'مورد غير مصرح', phone: '' }],
      });
    expect(res.status).toBe(403);
  });

  it('imports real shop supplier shapes atomically: rejects negative balances, normalizes -0.00 and placeholder "0" phones, posts balanced OpeningBalanceEquity/AccountsPayable GL, prevents duplicates, and allows subsequent payment without 409', async () => {
    const batchId = 'IMP2-SUP-REAL-1';
    const idemKey = `${batchId}:chunk:0`;
    const payload = {
      importBatchId: batchId,
      importMeta: {
        fileName: 'shop_suppliers.xlsx',
        totalRows: 5,
        subDinarZeroedCount: 1,
      },
      suppliers: [
        { row: 2, name: 'وهابي ياقو', phone: '0663270895', debt: 'دج -842,897.81', notes: '83' },
        { row: 3, name: 'inconnu', phone: '0', debt: '27,500.00 دج', notes: '1' },
        { row: 4, name: 'لوازم النضافة', phone: '0', debt: 'دج -0.00', notes: '20' },
        { row: 5, name: 'ZAKI', phone: '', debt: '1,772,482.40 دج', notes: '4' },
        { row: 6, name: 'zaki', phone: '', debt: 100, notes: 'dup' },
      ],
    };

    const res1 = await request(app)
      .post('/api/import/suppliers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res1.status).toBe(200);
    expect(res1.body.success).toBe(true);
    expect(res1.body.imported).toBe(3);
    expect(res1.body.skipped).toBe(2);
    expect(res1.body.errorDetails).toEqual([
      expect.objectContaining({
        row: 2,
        code: 'NEGATIVE_DEBT',
        name: 'وهابي ياقو',
      }),
      expect.objectContaining({
        row: 6,
        code: 'DUPLICATE_SUPPLIER_NAME_IN_FILE',
        name: 'zaki',
      }),
    ]);

    const importedSuppliers = db
      .prepare(
        'SELECT id, name, phone, balanceCents, internalNotes, import_batch_id FROM suppliers WHERE import_batch_id = ? ORDER BY name ASC'
      )
      .all(batchId);
    expect(importedSuppliers).toHaveLength(3);

    const zaki = importedSuppliers.find(s => s.name === 'ZAKI');
    expect(zaki).toMatchObject({
      phone: '',
      balanceCents: 177248300, // ceilToDinarCents(177248240)
      internalNotes: '4',
      import_batch_id: batchId,
    });

    const inconnu = importedSuppliers.find(s => s.name === 'inconnu');
    expect(inconnu).toMatchObject({
      phone: '',
      balanceCents: 2750000,
    });

    const cleaning = importedSuppliers.find(s => s.name === 'لوازم النضافة');
    expect(cleaning).toMatchObject({
      phone: '',
      balanceCents: 0,
    });

    // Opening balance documents & balanced GL entries (OpeningBalanceEquity DR / AccountsPayable CR)
    const docs = db
      .prepare(
        "SELECT id, type, amountCents, metadata FROM documents WHERE id LIKE 'DOC-SOPN-%' AND metadata LIKE ?"
      )
      .all(`%${batchId}%`);
    expect(docs).toHaveLength(2); // ZAKI and inconnu (0-debt row creates no doc)

    const zakiDoc = docs.find(d => JSON.parse(d.metadata).supplierId === zaki.id);
    expect(zakiDoc).toBeDefined();
    expect(zakiDoc.type).toBe('opening_balance');
    expect(zakiDoc.amountCents).toBe(177248300);

    const ledgerRows = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(zakiDoc.id);
    expect(ledgerRows).toEqual(
      expect.arrayContaining([
        { account: 'OpeningBalanceEquity', debitCents: 177248300, creditCents: 0 },
        { account: 'AccountsPayable', debitCents: 0, creditCents: 177248300 },
      ])
    );

    // Replay with the same Idempotency-Key MUST return duplicate:true with zero new rows
    const res2 = await request(app)
      .post('/api/import/suppliers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);
    expect(res2.body.imported).toBe(0);
    expect(res2.body.previousImported).toBe(3);

    const countAfterReplay = db
      .prepare('SELECT COUNT(*) AS c FROM suppliers WHERE import_batch_id = ?')
      .get(batchId).c;
    expect(countAfterReplay).toBe(3);

    // Paying against the imported opening balance succeeds cleanly without 409 SUPPLIER_PAYMENT_EXCEEDS_BALANCE
    const payRes = await request(app)
      .post(`/api/suppliers/${inconnu.id}/payment`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `IMP2-PAY-${inconnu.id}`)
      .send({
        amount: 10000,
        amountCents: 1000000,
        paymentMethod: 'cash',
        reference: 'TEST-PAY-1',
      });
    expect(payRes.status).toBe(200);
    expect(payRes.body.success).toBe(true);
    const inconnuAfterPay = db
      .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
      .get(inconnu.id);
    expect(inconnuAfterPay.balanceCents).toBe(1750000);
  });
});
