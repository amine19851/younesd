import { describe, it, expect } from 'vitest';
import { escapeCsvField, escapeNumericId, generateTreasuryHistoryCsv } from '../exportTreasuryCsv';
import type { ErpDocument } from '../../../../shared/types';

describe('Treasury CSV Export Security & Formatting (Phase 2)', () => {
  it('escapes standard text fields and protects against formula injection', () => {
    expect(escapeCsvField('توريد نقدية')).toBe('"توريد نقدية"');
    expect(escapeCsvField('تحويل "رسمي"')).toBe('"تحويل ""رسمي"""');
    expect(escapeCsvField(15000)).toBe('"15000"');
    expect(escapeCsvField(null)).toBe('""');
    expect(escapeCsvField(undefined)).toBe('""');

    // Formula injection hardening
    expect(escapeCsvField('=SUM(A1:A10)')).toBe('"\'=SUM(A1:A10)"');
    expect(escapeCsvField('+cmd|/c calc')).toBe('"\'+cmd|/c calc"');
    expect(escapeCsvField(-123)).toBe('"-123"');
    expect(escapeCsvField('-danger')).toBe('"\'-danger"');
    expect(escapeCsvField('@special')).toBe('"\'@special"');
  });

  it('formats numeric identifiers without scientific notation or truncation', () => {
    expect(escapeNumericId('TRF-100234')).toBe('"=""TRF-100234"""');
    expect(escapeNumericId('0550123456')).toBe('"=""0550123456"""');
    expect(escapeNumericId(null)).toBe('""');
    expect(escapeNumericId('—')).toBe('"—"');
  });

  it('generates valid CSV content with UTF-8 BOM, summary, and document rows', () => {
    const docs: ErpDocument[] = [
      {
        id: 'TRF-101',
        type: 'safe_deposit',
        date: '2026-11-23 10:30',
        amount: 25000,
        amountCents: 2500000,
        status: 'مكتملة',
        details: 'توريد إيرادات الصباح',
      },
      {
        id: 'TRF-102',
        type: 'safe_withdrawal',
        date: '2026-11-23 14:00',
        amount: 10000,
        amountCents: 1000000,
        status: 'مكتملة',
        details: 'تغذية صندوق الكاشير',
      },
    ];

    const csv = generateTreasuryHistoryCsv(docs, {
      cashBalance: 15000,
      safeBalance: 80000,
      bankBalance: 200000,
      totalLiquidity: 295000,
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('كشف حركة الخزينة والسيولة النقدية');
    expect(csv).toContain('رصيد صندوق الوردية (د.ج)');
    expect(csv).toContain('15000');
    expect(csv).toContain('رصيد الخزينة المركزية (د.ج)');
    expect(csv).toContain('80000');
    expect(csv).toContain('توريد للخزينة المركزية');
    expect(csv).toContain('تغذية الصندوق من الخزينة');
    expect(csv).toContain('TRF-101');
    expect(csv).toContain('25000');
  });
});
