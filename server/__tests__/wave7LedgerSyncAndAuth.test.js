import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import serverModule from '../index.js';
import { db } from '../db.js';
import { ShiftsRepository } from '../repositories/shifts.repository.js';
import { runIntegrityChecks } from '../services/integrityCheck.js';
import { changePin, enrollRecoveryCode, recoverOwnerPin } from '../services/auth.service.js';
import { summarizeRecentStockActivity } from '../routes/aiRoutes.js';

const { app } = serverModule;
const JWT_SECRET = process.env.JWT_SECRET || 'superpos_test_secret_must_be_24_chars_long';

describe('Wave 7 Remediation Suite: Opening Debt GL, Shift Cash GL, Multi-Owner Recovery, Token Version & Stock Stats', () => {
  beforeEach(() => {
    db.prepare(
      "DELETE FROM ledger WHERE documentRef LIKE 'DOC-OPN-%' OR documentRef LIKE 'SHIFT-%'"
    ).run();
    db.prepare("DELETE FROM documents WHERE id LIKE 'DOC-OPN-%'").run();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare("DELETE FROM customers WHERE phone LIKE '0777%'").run();
    db.prepare("DELETE FROM settings WHERE key = 'admin_recovery_key'").run();
  });

  it('[F-07] POST /api/customers and POST /api/import/customers with opening debt create balanced opening_balance GL entries and clean reconciliation', async () => {
    const createRes = await request(app)
      .post('/api/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        name: 'Opening Debt Customer',
        phone: '0777001122',
        debt: 350,
        creditLimit: 5000,
      });

    expect(createRes.status).toBe(200);
    const createdId = createRes.body.customer.id;
    expect(createRes.body.customer.currentDebtCents).toBe(35000);

    const reconcileRes = await request(app)
      .get(`/api/customers/${createdId}/reconcile`)
      .set('x-test-role', 'admin');
    expect(reconcileRes.status).toBe(200);
    expect(reconcileRes.body.reconciled).toBe(true);
    expect(reconcileRes.body.discrepancyCents).toBe(0);
    expect(reconcileRes.body.calculated.debtCents).toBe(35000);

    const impRes = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        customers: [{ name: 'CSV Debt Client', phone: '0777003344', debt: 620 }],
      });
    expect(impRes.status).toBe(200);
    expect(impRes.body.imported).toBe(1);

    const impCust = db.prepare('SELECT id FROM customers WHERE phone = ?').get('0777003344');
    const impRec = await request(app)
      .get(`/api/customers/${impCust.id}/reconcile`)
      .set('x-test-role', 'admin');
    expect(impRec.status).toBe(200);
    expect(impRec.body.reconciled).toBe(true);
    expect(impRec.body.discrepancyCents).toBe(0);
    expect(impRec.body.calculated.debtCents).toBe(62000);
  });

  it('[F-11] POST /api/shifts/:id/cash-event posts balanced GL entries without double-counting reconciliation or failing integrity checks', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ openingFloatCents: 100000 });
    expect(openRes.status).toBe(201);
    const shiftId = openRes.body.shiftId;

    const inRes = await request(app)
      .post(`/api/shifts/${shiftId}/cash-event`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ type: 'cash_in', amountCents: 25000, reason: 'صندوق إضافي' });
    expect(inRes.status).toBe(201);
    expect(inRes.body.documentRef).toMatch(/^SHIFT-EVENT-/);

    const outRes = await request(app)
      .post(`/api/shifts/${shiftId}/cash-event`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ type: 'cash_out', amountCents: 10000, reason: 'نثريات' });
    expect(outRes.status).toBe(201);
    expect(outRes.body.documentRef).toMatch(/^SHIFT-EVENT-/);

    const inLedger = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(inRes.body.documentRef);
    expect(inLedger).toHaveLength(2);
    expect(inLedger.find(r => r.account === 'Cash')?.debitCents).toBe(25000);
    expect(inLedger.find(r => r.account === 'ShiftCashAdjustment')?.creditCents).toBe(25000);

    const repo = new ShiftsRepository(db);
    const recon = repo.getShiftReconciliation(shiftId);
    // 1000 DA float + 250 DA in - 100 DA out = 1150 DA (NO double counting!)
    expect(recon.cashInEventsCents).toBe(25000);
    expect(recon.expensesCents).toBe(10000);
    expect(recon.otherCashMovementsCents).toBe(0);
    expect(recon.expectedCashCents).toBe(115000);

    const integrity = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    expect(integrity.checks.find(c => c.id === 'ledger_unbalanced')?.count).toBe(0);
    expect(integrity.checks.find(c => c.id === 'ledger_orphan_ref')?.count).toBe(0);
  });

  it('[F-13] supports multi-owner recovery enrollment/consumption and bumps token_version on changePin & recoverOwnerPin', async () => {
    const adminRole = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get();
    const pinHash1 = await argon2.hash('849201');
    const pinHash2 = await argon2.hash('938172');

    const owner1Id = db
      .prepare(
        `INSERT INTO users (username, full_name, pin_hash, role_id, is_active, must_change_credentials, token_version, created_at)
         VALUES (?, ?, ?, ?, 1, 0, 1, datetime('now'))`
      )
      .run(`w7_owner1_${Date.now()}`, 'Owner One', pinHash1, adminRole.id).lastInsertRowid;

    const owner2Id = db
      .prepare(
        `INSERT INTO users (username, full_name, pin_hash, role_id, is_active, must_change_credentials, token_version, created_at)
         VALUES (?, ?, ?, ?, 1, 0, 1, datetime('now'))`
      )
      .run(`w7_owner2_${Date.now()}`, 'Owner Two', pinHash2, adminRole.id).lastInsertRowid;

    try {
      // 1. Even with 2 active owners, Owner 1 can enroll recovery code
      const enrollRes = await enrollRecoveryCode(db, Number(owner1Id), '849201');
      expect(enrollRes.ok).toBe(true);
      expect(enrollRes.recoveryCode).toMatch(/^REC-/);

      // Issue JWT carrying tokenVersion=1 before PIN change/recovery
      const oldToken = jwt.sign(
        { id: Number(owner1Id), uid: Number(owner1Id), role: 'admin', tokenVersion: 1 },
        JWT_SECRET,
        { expiresIn: '1h' }
      );

      // 2. Recover Owner 1 PIN despite multiple active owners -> bumps token_version
      const recRes = await recoverOwnerPin(db, enrollRes.recoveryCode, '738291');
      expect(recRes.ok).toBe(true);
      expect(recRes.owner.id).toBe(Number(owner1Id));

      const vAfterRecover = db
        .prepare('SELECT token_version FROM users WHERE id = ?')
        .get(owner1Id).token_version;
      expect(vAfterRecover).toBe(2);

      // Old JWT is now rejected in production auth verification!
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const authCheck = await request(app)
          .get('/api/auth/session')
          .set('Authorization', `Bearer ${oldToken}`);
        expect(authCheck.status).toBe(401);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }

      // 3. changePin ALSO bumps token_version
      const changeRes = await changePin(db, Number(owner1Id), '738291', '519283');
      expect(changeRes.ok).toBe(true);
      const vAfterChange = db
        .prepare('SELECT token_version FROM users WHERE id = ?')
        .get(owner1Id).token_version;
      expect(vAfterChange).toBe(3);
    } finally {
      db.prepare('DELETE FROM sessions WHERE user_id IN (?, ?)').run(owner1Id, owner2Id);
      db.prepare('DELETE FROM audit_logs WHERE entity_id IN (?, ?)').run(
        String(owner1Id),
        String(owner2Id)
      );
      db.prepare('DELETE FROM users WHERE id IN (?, ?)').run(owner1Id, owner2Id);
    }
  }, 30000);

  it('[F-15] summarizeRecentStockActivity counts voucher_type sales and returns accurately instead of undefined l.type', () => {
    const summary = summarizeRecentStockActivity([
      { voucher_type: 'Sales Invoice', voucher_ref: 'DOC-SAL-1' },
      { voucher_type: 'Sales Invoice - Composite Component', voucher_ref: 'DOC-SAL-2' },
      { voucher_type: 'Sales Invoice - Composite Component', voucher_ref: 'DOC-SAL-2' },
      { voucher_type: 'Sales Return', voucher_ref: 'DOC-RET-1' },
      { voucher_type: 'Sales Return - Composite Component', voucher_ref: 'DOC-RET-2' },
      { voucher_type: 'Purchase Receipt', voucher_ref: 'DOC-PUR-1' },
    ]);
    expect(summary).toEqual({ salesCount: 2, returnsCount: 2 });
  });
});
