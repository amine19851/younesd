import { describe, it, expect } from 'vitest';
import {
  generateSupplierStatementCsv,
  generateSuppliersListCsv,
  escapeCsvField,
  escapeNumericId,
} from '../exportSuppliersCsv';
import type { Supplier } from '../../../../../data/procurementTypes';
import type { SupplierStatement } from '../supplierLedger';

describe('exportSuppliersCsv (Phase 3)', () => {
  it('escapes quotes and handles special characters properly', () => {
    expect(escapeCsvField('شركة "الأمل" للتجارة')).toBe('"شركة ""الأمل"" للتجارة"');
    expect(escapeCsvField('بجاية, الجزائر')).toBe('"بجاية, الجزائر"');
    expect(escapeCsvField(null)).toBe('""');
    expect(escapeCsvField(15000)).toBe('"15000"');
  });

  it('sanitizes formula injection characters with leading single quote in escapeCsvField', () => {
    expect(escapeCsvField('=SUM(A1:A10)')).toBe('"\'=SUM(A1:A10)"');
    expect(escapeCsvField('+213550123456')).toBe('"\'+213550123456"');
    expect(escapeCsvField('-100')).toBe('"\'-100"');
    expect(escapeCsvField('@cmd')).toBe('"\'@cmd"');
    expect(escapeCsvField('\ttab')).toBe('"\'\ttab"');
    expect(escapeCsvField('\rreturn')).toBe('"\'\rreturn"');
  });

  it('formats long numeric and fiscal IDs with escapeNumericId to protect Excel text rendering', () => {
    expect(escapeNumericId('0550123456')).toBe('"=""0550123456"""');
    expect(escapeNumericId('000106012345678')).toBe('"=""000106012345678"""');
    expect(escapeNumericId('002 00006 1234567890 55')).toBe('"=""002 00006 1234567890 55"""');
    expect(escapeNumericId('—')).toBe('"—"');
    expect(escapeNumericId(null)).toBe('""');
    expect(escapeNumericId(undefined)).toBe('""');
    // Formula defense fallback in escapeNumericId
    expect(escapeNumericId('=1+2')).toBe('"\'=1+2"');
  });

  it('generates supplier statement CSV with UTF-8 BOM, aging breakdown, and running ledger rows', () => {
    const mockStatement: SupplierStatement = {
      totalDebt: 35000,
      aging: {
        d0_30: 20000,
        d31_60: 10000,
        d61_90: 5000,
        d90_plus: 0,
      },
      rows: [
        {
          id: 'row-1',
          kind: 'invoice',
          date: '2026-11-01T10:00:00Z',
          label: 'فاتورة توريد #FAC-101',
          amount: 50000,
          runningBalance: 50000,
        },
        {
          id: 'row-2',
          kind: 'payment',
          date: '2026-11-05T12:00:00Z',
          label: 'دفعة مسددة #REC-55',
          amount: 15000,
          runningBalance: 35000,
        },
      ],
    };

    const csv = generateSupplierStatementCsv(mockStatement, 'مؤسسة الزيتون');

    // Must start with UTF-8 BOM
    expect(csv.startsWith('\uFEFF')).toBe(true);

    // Must contain supplier info and statement headers
    expect(csv).toContain('كشف حساب مورد دفتري');
    expect(csv).toContain('مؤسسة الزيتون');
    expect(csv).toContain('"35000"');

    // Must contain aging breakdown
    expect(csv).toContain('تقادم الديون 0-30 يوم');
    expect(csv).toContain('"20000"');
    expect(csv).toContain('"10000"');

    // Must contain rows with running balance
    expect(csv).toContain('فاتورة مشتريات');
    expect(csv).toContain('فاتورة توريد #FAC-101');
    expect(csv).toContain('دفعة مسددة');
  });

  it('generates global suppliers list CSV with fiscal and logistics fields', () => {
    const mockSuppliers: Supplier[] = [
      {
        id: 'sup-alpha',
        name: 'سيفيتال للصناعات الغذائية',
        company: 'Cevital SPA',
        category: 'زيوت وسكر',
        phone: '0550123456',
        phoneSecondary: '0660123456',
        address: 'المنطقة الصناعية بجاية',
        marketRegion: 'الشرق',
        nif: '000106012345678',
        rc: '06/00-0012345B16',
        nis: '123456789012345',
        articleNo: '06012345',
        ccp: '00123456 Clé 22',
        rib: '002 00006 1234567890 55',
        debt: 120000,
        creditLimit: 500000,
        status: 'نشط',
        lastSupply: '2026-11-14',
        regDate: '2026-01-01',
        paymentTerms: 'مؤجل 30 يوم',
        driverName: 'رشيد الموزع',
        driverPlate: '00555-116-06',
        internalNotes: '',
        communicationMethod: 'الهاتف',
        outstandingBalance: 120000,
      },
    ];

    const getBalance = (s: Supplier) => s.debt;

    const csv = generateSuppliersListCsv(mockSuppliers, getBalance);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('سيفيتال للصناعات الغذائية');
    expect(csv).toContain('Cevital SPA');
    expect(csv).toContain('"=""000106012345678"""'); // NIF as Excel text
    expect(csv).toContain('"=""06/00-0012345B16"""'); // RC as Excel text
    expect(csv).toContain('"=""002 00006 1234567890 55"""'); // RIB as Excel text
    expect(csv).toContain('"=""0550123456"""'); // Phone with leading zero as Excel text
    expect(csv).toContain('رشيد الموزع'); // Driver
    expect(csv).toContain('00555-116-06'); // Plate
    expect(csv).toContain('"120000"'); // Balance
  });
});
