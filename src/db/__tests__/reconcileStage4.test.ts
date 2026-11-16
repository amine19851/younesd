import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../database';
import { reconcileCustomers } from '../reconcile';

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
});
