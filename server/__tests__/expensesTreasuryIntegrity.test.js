const request = require('supertest');
const { app, db } = require('../index');

describe('Expenses & Treasury Financial Core Integrity (Phase 1)', () => {
  const testId = `test-${Date.now()}`;

  describe('1. Expenses Persistence & Data Integrity', () => {
    it('creates expense with paymentSource (safe), recipient, and amountCents', async () => {
      const expId = `EXP-TEST-${testId}-1`;
      const docId = `DOC-${expId}`;
      const idemKey = `idem-${expId}`;

      const res = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 4500,
          date: '2026-11-23',
          notes: 'شراء أدوات صيانة وإصلاح',
          category: 'صيانة',
          reference: 'صيانة مكيف الهواء',
          paymentSource: 'safe',
          recipient: 'أحمد الفني للتبريد',
          idempotencyKey: idemKey,
          newDoc: {
            id: docId,
            type: 'expense',
            date: '2026-11-23',
            amount: 4500,
            amountCents: 450000,
            status: 'posted',
            reference: 'صيانة مكيف الهواء',
          },
          entries: [
            {
              id: `LED-${expId}-1`,
              date: '2026-11-23',
              account: 'expense',
              debit: 4500,
              debitCents: 450000,
              credit: 0,
              creditCents: 0,
              description: 'مصروف صيانة',
              documentRef: docId,
            },
            {
              id: `LED-${expId}-2`,
              date: '2026-11-23',
              account: 'safe',
              debit: 0,
              debitCents: 0,
              credit: 4500,
              creditCents: 450000,
              description: 'سداد من الخزينة المركزية',
              documentRef: docId,
            },
          ],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.duplicate).toBe(false);
      expect(res.body.expense.paymentSource).toBe('safe');
      expect(res.body.expense.recipient).toBe('أحمد الفني للتبريد');
      expect(res.body.expense.amountCents).toBe(450000);

      // Verify DB row in expenses table
      const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(expId);
      expect(row).toBeDefined();
      expect(row.amount).toBe(4500);
      expect(row.amountCents).toBe(450000);
      expect(row.paymentSource).toBe('safe');
      expect(row.recipient).toBe('أحمد الفني للتبريد');

      // Verify documents table
      const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
      expect(docRow).toBeDefined();
      expect(docRow.amountCents).toBe(450000);
      const metadata = JSON.parse(docRow.metadata || '{}');
      expect(metadata.paymentSource).toBe('safe');
      expect(metadata.recipient).toBe('أحمد الفني للتبريد');
      expect(docRow.idempotencyKey).toBe(idemKey);

      // Verify ledger rows
      const ledgerRows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docId);
      expect(ledgerRows.length).toBe(2);
      const safeEntry = ledgerRows.find(l => l.account === 'safe');
      expect(safeEntry).toBeDefined();
      expect(safeEntry.creditCents).toBe(450000);
    });

    it('retrieves expenses via GET /api/expenses with persisted paymentSource and recipient', async () => {
      const expId = `EXP-TEST-${testId}-2`;
      const idemKey = `idem-${expId}`;

      await request(app).post('/api/expenses').set('x-test-role', 'admin').send({
        id: expId,
        amount: 12000,
        date: '2026-11-23',
        notes: 'فاتورة الكهرباء لشهر نوفمبر',
        category: 'خدمات',
        reference: 'فاتورة سونلغاز',
        paymentSource: 'bank',
        recipient: 'شركة سونلغاز',
        idempotencyKey: idemKey,
      });

      const getRes = await request(app).get('/api/expenses').set('x-test-role', 'manager');
      expect(getRes.status).toBe(200);
      expect(getRes.body.success).toBe(true);

      const target = getRes.body.expenses.find(e => e.id === expId);
      expect(target).toBeDefined();
      expect(target.amount).toBe(12000);
      expect(target.amountCents).toBe(1200000);
      expect(target.paymentSource).toBe('bank');
      expect(target.recipient).toBe('شركة سونلغاز');
    });

    it('rejects unbalanced ledger entries with 400', async () => {
      const expId = `EXP-TEST-${testId}-unbalanced`;
      const res = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 5000,
          date: '2026-11-23',
          idempotencyKey: `idem-${expId}`,
          entries: [
            {
              id: `LED-${expId}-1`,
              account: 'expense',
              debit: 5000,
              debitCents: 500000,
              credit: 0,
            },
            {
              id: `LED-${expId}-2`,
              account: 'cash',
              debit: 0,
              credit: 4000, // Unbalanced!
              creditCents: 400000,
            },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Unbalanced ledger entries');
    });

    it('rejects non-whole dinars with code NON_WHOLE_DINARS', async () => {
      const expId = `EXP-TEST-${testId}-frac`;
      const res = await request(app)
        .post('/api/expenses')
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 1500.5,
          date: '2026-11-23',
          idempotencyKey: `idem-${expId}`,
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('NON_WHOLE_DINARS');
    });

    it('is strictly idempotent on duplicate submission', async () => {
      const expId = `EXP-TEST-${testId}-idem`;
      const idemKey = `idem-${expId}`;

      const res1 = await request(app).post('/api/expenses').set('x-test-role', 'admin').send({
        id: expId,
        amount: 3000,
        date: '2026-11-23',
        notes: 'مطبوعات وأوراق',
        category: 'نثريات',
        idempotencyKey: idemKey,
      });

      expect(res1.status).toBe(200);
      expect(res1.body.duplicate).toBe(false);

      const res2 = await request(app).post('/api/expenses').set('x-test-role', 'admin').send({
        id: expId,
        amount: 3000,
        date: '2026-11-23',
        notes: 'مطبوعات وأوراق',
        category: 'نثريات',
        idempotencyKey: idemKey,
      });

      expect(res2.status).toBe(200);
      expect(res2.body.duplicate).toBe(true);
    });
  });

  describe('2. Expense Templates Integrity', () => {
    it('creates and retrieves expense template with amountCents', async () => {
      const tplId = `TPL-TEST-${testId}`;
      const idemKey = `idem-${tplId}`;

      const res = await request(app)
        .post('/api/expense-templates')
        .set('x-test-role', 'admin')
        .send({
          id: tplId,
          name: 'إيجار المحل التجاري',
          amount: 60000,
          category: 'إيجار',
          frequency: 'monthly',
          isFixed: true,
          idempotencyKey: idemKey,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.template.amountCents).toBe(6000000);
      expect(res.body.template.isFixed).toBe(true);

      const getRes = await request(app).get('/api/expense-templates').set('x-test-role', 'manager');
      expect(getRes.status).toBe(200);
      const target = getRes.body.templates.find(t => t.id === tplId);
      expect(target).toBeDefined();
      expect(target.amountCents).toBe(6000000);
      expect(target.isFixed).toBe(true);
    });

    it('deletes expense template idempotently', async () => {
      const tplId = `TPL-DEL-${testId}`;
      await request(app)
        .post('/api/expense-templates')
        .set('x-test-role', 'admin')
        .send({
          id: tplId,
          name: 'قالب للحذف',
          amount: 1000,
          category: 'نثريات',
          idempotencyKey: `idem-${tplId}`,
        });

      const delRes = await request(app)
        .delete(`/api/expense-templates/${tplId}`)
        .set('x-test-role', 'admin')
        .send({ idempotencyKey: `idem-del-${tplId}` });

      expect(delRes.status).toBe(200);
      expect(delRes.body.deleted).toBe(true);

      // Verify deletion in DB
      const row = db.prepare('SELECT * FROM expense_templates WHERE id = ?').get(tplId);
      expect(row).toBeUndefined();

      // Deleting again with same idempotency key returns duplicate: true
      const delDup = await request(app)
        .delete(`/api/expense-templates/${tplId}`)
        .set('x-test-role', 'admin')
        .send({ idempotencyKey: `idem-del-${tplId}` });

      expect(delDup.status).toBe(200);
      expect(delDup.body.duplicate).toBe(true);
    });
  });
});
