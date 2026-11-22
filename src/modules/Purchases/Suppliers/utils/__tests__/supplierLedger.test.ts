import { describe, it, expect } from 'vitest';
import {
  makeOpeningBalance,
  computeBalanceFromDocs,
  computeAgingFromDocs,
  buildStatementFromDocs,
  type LedgerDocument,
} from '../supplierLedger';

describe('supplierLedger', () => {
  it('creates an opening balance correctly', () => {
    const doc = makeOpeningBalance('sup1', 1500, '2026-08-01', 'Opening');
    expect(doc.type).toBe('opening_balance');
    expect(doc.supplierId).toBe('sup1');
    expect(doc.amount).toBe(1500);
    expect(doc.date).toBe('2026-08-01');
    expect(doc.ref).toBe('Opening');
    expect(doc.id).toBeDefined();
  });

  it('computes balance from docs correctly', () => {
    const docs: LedgerDocument[] = [
      makeOpeningBalance('sup1', 1000, '2026-08-01'), // +1000
      {
        id: '1',
        type: 'invoice',
        supplierId: 'sup1',
        amount: 500,
        date: '2026-08-02',
        dueDate: '2026-08-10',
      }, // +500
      { id: '2', type: 'payment', supplierId: 'sup1', amount: 300, date: '2026-08-03' }, // -300
      { id: '3', type: 'return', supplierId: 'sup1', amount: 100, date: '2026-08-04' }, // -100
    ];

    const balance = computeBalanceFromDocs(docs);
    expect(balance).toBe(1100); // 1000 + 500 - 300 - 100 = 1100
  });

  it('computes aging from docs correctly', () => {
    const asOf = new Date('2026-08-15');
    const docs: LedgerDocument[] = [
      {
        id: '1',
        type: 'invoice',
        supplierId: 'sup1',
        amount: 500,
        date: '2026-08-02',
        dueDate: '2026-08-10',
      }, // 5 days late
    ];
    const aging = computeAgingFromDocs(docs, asOf);
    expect(aging.d0_30).toBe(500);
    expect(aging.d31_60).toBe(0);
  });

  it('builds statement from docs correctly', () => {
    const docs: LedgerDocument[] = [
      makeOpeningBalance('sup1', 1000, '2026-08-01'),
      {
        id: '1',
        type: 'invoice',
        supplierId: 'sup1',
        amount: 500,
        date: '2026-08-02',
        dueDate: '2026-08-10',
      },
    ];
    const statement = buildStatementFromDocs(docs, '2026-08-15');
    expect(statement.totalDebt).toBe(1500);
    expect(statement.rows.length).toBeGreaterThan(0);
    expect(statement.aging.d0_30).toBeGreaterThanOrEqual(0);
    const openingRow = statement.rows.find(r => r.kind === 'opening_balance');
    expect(openingRow).toBeDefined();
    expect(openingRow?.label).toBe('رصيد افتتاحي');
  });

  it('handles invalid or empty dates gracefully without throwing RangeError', () => {
    const docs: LedgerDocument[] = [
      {
        id: 'inv-empty-date',
        type: 'invoice',
        supplierId: 'sup1',
        amount: 500,
        date: '',
        dueDate: '',
      },
      {
        id: 'inv-bad-date',
        type: 'invoice',
        supplierId: 'sup1',
        amount: 300,
        date: 'not-a-valid-date',
      },
    ];

    expect(() => computeAgingFromDocs(docs, new Date())).not.toThrow();
    expect(() => buildStatementFromDocs(docs, 'invalid-as-of')).not.toThrow();

    const statement = buildStatementFromDocs(docs);
    expect(statement.totalDebt).toBe(800);
    expect(statement.rows.length).toBe(2);
  });
});
