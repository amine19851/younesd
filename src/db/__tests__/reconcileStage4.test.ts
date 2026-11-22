import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../database';
import { reconcileCustomers, reconcileProducts } from '../reconcile';

describe('Stage 4 Reconcile Offline Entity Preservation', () => {
  beforeEach(async () => {
    await db.customers.clear();
  });

  it('preserves offline customers with TMP-CUST- prefix during reconcileCustomers', async () => {
    // 1. Seed a pending offline customer with TMP-CUST- prefix and a synced customer
    await db.customers.bulkPut([
      {
        id: 'TMP-CUST-12345',
        name: 'زبون أوفلاين مؤقت',
        phone: '0550112233',
        debt: 500,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 500,
        creditLimit: 10000,
        balance: -500,
      },
      {
        id: 1,
        name: 'زبون قديم',
        phone: '0550998877',
        debt: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
        creditLimit: 10000,
        balance: 0,
      },
    ]);

    // 2. Reconcile with server customers list (which does not yet include TMP-CUST-12345)
    const serverCustomers = [
      {
        id: 1,
        name: 'زبون قديم محدث',
        phone: '0550998877',
        debt: 200,
        creditBalance: 0,
        loyaltyPoints: 10,
        lifetimeValue: 200,
        creditLimit: 10000,
        balance: -200,
      },
    ];

    const res = await reconcileCustomers(serverCustomers);
    expect(res.success).toBe(true);

    const allLocal = await db.customers.toArray();
    expect(allLocal.length).toBe(2);
    const preservedOffline = allLocal.find(c => c.id === 'TMP-CUST-12345');
    expect(preservedOffline).toBeDefined();
    expect(preservedOffline?.name).toBe('زبون أوفلاين مؤقت');
  });

  it('locks product entities and preserves local optimistic stock when pending outbox has payload.items', async () => {
    await db.products.clear();
    await db.outbox.clear();

    // 1. Local product with optimistic deducted stock (e.g. return was recorded locally: stock 10 -> 6)
    await db.products.put({
      id: 99,
      name: 'منتج قيد الإرجاع',
      barcode: '999999',
      buyPrice: 100,
      sellPrice: 150,
      shopStock: 6,
      warehouseStock: 0,
      category: 'عام',
    } as unknown as import('../../shared/types').Product);

    // 2. Pending outbox item with items array
    await db.outbox.put({
      id: 1,
      endpoint: '/api/suppliers/sup-1/return',
      method: 'POST',
      payload: {
        items: [{ productId: 99, qty: 4 }],
      },
      idempotencyKey: 'idem-outbox-ret-1',
      status: 'pending',
      retries: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    // 3. Stale server snapshot comes with old stock 10
    const serverProducts = [
      {
        id: 99,
        name: 'منتج قيد الإرجاع',
        barcode: '999999',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 10,
        warehouseStock: 0,
        category: 'عام',
      },
    ];

    const res = await reconcileProducts(
      serverProducts as unknown as import('../../shared/types').Product[]
    );
    expect(res.success).toBe(true);

    // 4. Local product must retain optimistic stock 6 rather than overwritten with stale 10
    const reconciled = await db.products.get(99);
    expect(reconciled).toBeDefined();
    expect(reconciled?.shopStock).toBe(6);
  });
});
