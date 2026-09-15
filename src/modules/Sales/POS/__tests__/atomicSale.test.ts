import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../../../../db/database';
import { persistSaleAtomic, type SalePayload } from '../../../../db/repositories/salesRepository';
import type { Customer, ErpDocument, LedgerEntry, Product } from '../../../../shared/types';

describe('Atomic Sale POS Checkout with Dexie', () => {
  beforeEach(async () => {
    // إفراغ الجداول قبل كل اختبار لضمان بيئة نظيفة
    await db.syncQueue.clear();
    await db.documents.clear();
    await db.ledger.clear();
    await db.products.clear();
    await db.customers.clear();
  });

  const dummyPayload: SalePayload = {
    syncPayload: {
      id: 'SYNC-1',
      type: 'checkout',
      status: 'pending',
      timestamp: Date.now(),
      retries: 0,
      data: {},
    },
    newDoc: {
      id: 'DOC-1',
      type: 'sale',
      date: new Date().toISOString(),
      amount: 1000,
      cashier: 'Test',
      details: [],
    } as ErpDocument,
    entries: [
      {
        id: 'LEDGER-1',
        date: new Date().toISOString(),
        account: 'cash',
        debit: 1000,
        credit: 0,
        description: 'Test',
        documentRef: 'DOC-1',
      } as LedgerEntry,
    ],
    productsToUpdate: [
      {
        id: 1,
        name: 'Prod1',
        barcode: '111',
        category: 'A',
        buyPrice: 80,
        sellPrice: 100,
        shopStock: 9,
        warehouseStock: 0,
        minStock: 0,
      } as Product,
    ],
    updatedCustomer: {
      id: 1,
      name: 'Cust1',
      phone: '00',
      lifetimeValue: 1000,
      debt: 0,
      creditBalance: 0,
      loyaltyPoints: 0,
      creditLimit: 0,
      balance: 0,
    } as Customer,
  };

  it('حالة نجاح: تأكّد أن الصفوف كُتبت في الجداول الخمسة', async () => {
    await persistSaleAtomic(db, dummyPayload);

    const syncCount = await db.syncQueue.count();
    const docCount = await db.documents.count();
    const ledgerCount = await db.ledger.count();
    const prodCount = await db.products.count();
    const custCount = await db.customers.count();

    expect(syncCount).toBe(1);
    expect(docCount).toBe(1);
    expect(ledgerCount).toBe(1);
    expect(prodCount).toBe(1);
    expect(custCount).toBe(1);
  });

  it('حالة فشل: تأكّد أن الطابور وباقي الجداول فارغة عند فشل أحد الجداول (تراجع/Rollback)', async () => {
    // سنقوم بتزييف خطأ في جدول المنتجات لجعل المعاملة تفشل من الداخل
    const mockBulkPut = vi
      .spyOn(db.products, 'bulkPut')
      .mockRejectedValueOnce(new Error('Fake Error in products update'));

    await expect(persistSaleAtomic(db, dummyPayload)).rejects.toThrow(
      'Fake Error in products update'
    );

    // التحقق من أن التراجع (Rollback) تم بنجاح ولم يكتب أي شيء في الجداول التي سبق أمرها المنتجات
    const syncCount = await db.syncQueue.count();
    const docCount = await db.documents.count();
    const ledgerCount = await db.ledger.count();
    const prodCount = await db.products.count();

    expect(syncCount).toBe(0);
    expect(docCount).toBe(0);
    expect(ledgerCount).toBe(0);
    expect(prodCount).toBe(0);

    mockBulkPut.mockRestore();
  });
});
