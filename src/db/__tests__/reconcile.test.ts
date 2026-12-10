import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { db } from '../database';
import {
  reconcileProducts,
  reconcileCustomers,
  isValidEntityId,
  isValidEntityRow,
} from '../reconcile';
import { useStore } from '../../store/useStore';
import type { CartItem, Product, Customer, HeldCart } from '../../shared/types';
import type { OutboxItem } from '../outbox';

describe('Zombie Purge Reconcile (ARCH-1 PR2)', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await db.products.clear();
    await db.customers.clear();
    await db.outbox.clear();
    await db.heldCarts.clear();
    useStore.setState({ heldCarts: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('ID and Row Validators', () => {
    it('isValidEntityId accepts valid positive numbers and non-empty strings', () => {
      expect(isValidEntityId(1)).toBe(true);
      expect(isValidEntityId(9999)).toBe(true);
      expect(isValidEntityId('prod-123')).toBe(true);
      expect(isValidEntityId('  cust-1  ')).toBe(true);

      expect(isValidEntityId(0)).toBe(false);
      expect(isValidEntityId(-1)).toBe(false);
      expect(isValidEntityId(NaN)).toBe(false);
      expect(isValidEntityId(Infinity)).toBe(false);
      expect(isValidEntityId('')).toBe(false);
      expect(isValidEntityId('   ')).toBe(false);
      expect(isValidEntityId(null)).toBe(false);
      expect(isValidEntityId(undefined)).toBe(false);
      expect(isValidEntityId({})).toBe(false);
    });

    it('isValidEntityRow validates object with valid id', () => {
      expect(isValidEntityRow({ id: 1, name: 'Product 1' })).toBe(true);
      expect(isValidEntityRow({ id: 'p-1', name: 'Product 1' })).toBe(true);

      expect(isValidEntityRow(null)).toBe(false);
      expect(isValidEntityRow(undefined)).toBe(false);
      expect(isValidEntityRow('string')).toBe(false);
      expect(isValidEntityRow([])).toBe(false);
      expect(isValidEntityRow({ name: 'No ID' })).toBe(false);
      expect(isValidEntityRow({ id: '', name: 'Empty ID' })).toBe(false);
      expect(isValidEntityRow({ id: null, name: 'Null ID' })).toBe(false);
    });
  });

  describe('Core Reconcile & Purge Behavior', () => {
    it('product deleted on server disappears locally after reconcile', async () => {
      // Seed two products in local Dexie
      await db.products.bulkAdd([
        { id: 1, name: 'Active Product', buyPrice: 50, sellPrice: 100 } as Product,
        {
          id: 2,
          name: 'Zombie Product (Deleted on Server)',
          buyPrice: 40,
          sellPrice: 80,
        } as Product,
      ]);
      expect(await db.products.count()).toBe(2);

      // Server only returns Active Product (id 1)
      const serverResponse = [{ id: 1, name: 'Active Product', buyPrice: 50, sellPrice: 100 }];

      const result = await reconcileProducts(serverResponse);

      expect(result.success).toBe(true);
      expect(await db.products.count()).toBe(1);
      expect(await db.products.get(1)).toBeDefined();
      expect(await db.products.get(2)).toBeUndefined(); // Zombie was purged!
    });

    it('customer deleted on server disappears locally', async () => {
      // Seed two customers in local Dexie
      await db.customers.bulkAdd([
        { id: 10, name: 'Active Customer', phone: '0555123456' } as Customer,
        { id: 20, name: 'Zombie Customer (Deleted on Server)', phone: '0555987654' } as Customer,
      ]);
      expect(await db.customers.count()).toBe(2);

      // Server only returns Active Customer (id 10)
      const serverResponse = [{ id: 10, name: 'Active Customer', phone: '0555123456' }];

      const result = await reconcileCustomers(serverResponse);

      expect(result.success).toBe(true);
      expect(await db.customers.count()).toBe(1);
      expect(await db.customers.get(10)).toBeDefined();
      expect(await db.customers.get(20)).toBeUndefined(); // Zombie customer was purged!
    });

    it('preserves pending offline entities with tmp_ id during reconcile', async () => {
      // Seed an active customer, an offline created customer (tmp_), and a zombie customer
      await db.customers.bulkAdd([
        { id: 10, name: 'Active Customer', phone: '0555123456' } as Customer,
        {
          id: 'tmp_customer_999',
          name: 'Offline Created Customer',
          phone: '0777123456',
        } as Customer,
        { id: 20, name: 'Zombie Customer', phone: '0555987654' } as Customer,
      ]);

      expect(await db.customers.count()).toBe(3);

      // Server returns only Active Customer (10)
      const serverResponse = [{ id: 10, name: 'Active Customer', phone: '0555123456' }];

      const result = await reconcileCustomers(serverResponse);
      expect(result.success).toBe(true);

      // Count should be 2: Active Customer (10) + Offline Customer (tmp_customer_999)
      expect(await db.customers.count()).toBe(2);
      expect(await db.customers.get(10)).toBeDefined();
      const localCustomers = await db.customers.toArray();
      expect(localCustomers.some(c => c.id === 'tmp_customer_999')).toBe(true);
      expect(await db.customers.get(20)).toBeUndefined(); // Zombie 20 purged!
    });

    it('failed fetch (reject / non-2xx) does NOT clear local tables', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await db.products.add({ id: 101, name: 'Keep Me' } as Product);
      await db.customers.add({ id: 201, name: 'Keep Me Customer' } as Customer);

      // 1. null response
      const resNull = await reconcileProducts(null);
      expect(resNull.success).toBe(false);
      expect(resNull.reason).toBe('FETCH_FAILED');
      expect(await db.products.count()).toBe(1);

      // 2. undefined response
      const resUndef = await reconcileCustomers(undefined);
      expect(resUndef.success).toBe(false);
      expect(await db.customers.count()).toBe(1);

      // 3. Error object (fetch reject / timeout)
      const resErr = await reconcileProducts(new Error('Network timeout'));
      expect(resErr.success).toBe(false);
      expect(await db.products.count()).toBe(1);

      // 4. Non-2xx error payload
      const resNon2xx = await reconcileCustomers({ error: 'Internal Server Error', status: 500 });
      expect(resNon2xx.success).toBe(false);
      expect(await db.customers.count()).toBe(1);

      expect(warnSpy).toHaveBeenCalled();
      expect(await db.products.get(101)).toBeDefined();
      expect(await db.customers.get(201)).toBeDefined();
    });

    it('empty server response does NOT clear a non-empty local table', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Seed local table
      await db.products.bulkAdd([
        { id: 1, name: 'Prod 1' } as Product,
        { id: 2, name: 'Prod 2' } as Product,
      ]);
      expect(await db.products.count()).toBe(2);

      // Server returns empty array while local table has items -> Guard must trip!
      const result = await reconcileProducts([]);

      expect(result.success).toBe(false);
      expect(result.reason).toBe('SUSPICIOUS_EMPTY_RESPONSE');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('server returned 0 items but local table has 2 items (suspicious)')
      );

      // Local products must remain 100% intact
      expect(await db.products.count()).toBe(2);
      expect(await db.products.get(1)).toBeDefined();
      expect(await db.products.get(2)).toBeDefined();
    });

    it('empty server response when local table is ALSO empty succeeds normally', async () => {
      expect(await db.products.count()).toBe(0);

      const result = await reconcileProducts([]);
      expect(result.success).toBe(true);
      expect(await db.products.count()).toBe(0);
    });

    it('malformed response (non-array / missing ids) does NOT clear', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await db.products.add({ id: 50, name: 'Safe Product' } as Product);

      // 1. Non-array: object
      const resObj = await reconcileProducts({ id: 1, name: 'Not an array' });
      expect(resObj.success).toBe(false);
      expect(resObj.reason).toBe('NOT_AN_ARRAY');
      expect(await db.products.count()).toBe(1);

      // 2. Non-array: primitive
      const resPrim = await reconcileProducts('corrupted string response');
      expect(resPrim.success).toBe(false);
      expect(resPrim.reason).toBe('NOT_AN_ARRAY');
      expect(await db.products.count()).toBe(1);

      // 3. Array with missing id
      const resNoId = await reconcileProducts([{ name: 'No ID row' }]);
      expect(resNoId.success).toBe(false);
      expect(resNoId.reason).toBe('SHAPE_VALIDATION_FAILED');
      expect(await db.products.count()).toBe(1);

      // 4. Array with null id
      const resNullId = await reconcileProducts([{ id: null, name: 'Null ID' }]);
      expect(resNullId.success).toBe(false);
      expect(resNullId.reason).toBe('SHAPE_VALIDATION_FAILED');
      expect(await db.products.count()).toBe(1);

      // 5. Array with empty string id
      const resEmptyId = await reconcileProducts([{ id: '   ', name: 'Blank ID' }]);
      expect(resEmptyId.success).toBe(false);
      expect(resEmptyId.reason).toBe('SHAPE_VALIDATION_FAILED');
      expect(await db.products.count()).toBe(1);

      expect(warnSpy).toHaveBeenCalled();
      expect(await db.products.get(50)).toBeDefined();
    });

    it('paginated or partial response does NOT clear', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await db.products.add({ id: 70, name: 'Local Product' } as Product);

      const result = await reconcileProducts([{ id: 80, name: 'Partial Page 1' }], {
        isPartial: true,
      });

      expect(result.success).toBe(false);
      expect(result.reason).toBe('PAGINATED_OR_PARTIAL');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('paginated or partial'));
      expect(await db.products.count()).toBe(1);
      expect(await db.products.get(70)).toBeDefined();
    });

    it('transaction atomicity: if bulkAdd throws mid-way, the old data is still intact', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await db.products.bulkAdd([
        { id: 10, name: 'Existing 1' } as Product,
        { id: 20, name: 'Existing 2' } as Product,
      ]);
      expect(await db.products.count()).toBe(2);

      // Spy on bulkAdd to simulate mid-transaction failure
      const bulkAddSpy = vi
        .spyOn(db.products, 'bulkAdd')
        .mockRejectedValueOnce(new Error('Simulated disk/constraint write failure'));

      const result = await reconcileProducts([
        { id: 30, name: 'New 30' },
        { id: 40, name: 'New 40' },
      ]);

      expect(result.success).toBe(false);
      expect(result.reason).toBe('TRANSACTION_FAILED');
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('transaction failed and rolled back'),
        expect.any(Error)
      );

      // Rollback verification: Old data is completely preserved!
      expect(await db.products.count()).toBe(2);
      expect(await db.products.get(10)).toBeDefined();
      expect(await db.products.get(20)).toBeDefined();

      bulkAddSpy.mockRestore();
    });

    it('outbox rows are untouched after reconcile', async () => {
      const outboxItem: OutboxItem = {
        id: 1,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: { test: 123 },
        idempotencyKey: 'idem-123',
        status: 'pending',
        retries: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await db.outbox.add(outboxItem);
      expect(await db.outbox.count()).toBe(1);

      await db.products.add({ id: 1, name: 'Prod 1' } as Product);
      await db.customers.add({ id: 1, name: 'Cust 1' } as Customer);

      // Reconcile products & customers
      await reconcileProducts([{ id: 1, name: 'Prod 1 Updated' }]);
      await reconcileCustomers([{ id: 1, name: 'Cust 1 Updated' }]);

      // Verify outbox was never touched
      expect(await db.outbox.count()).toBe(1);
      const outboxEntry = await db.outbox.get(1);
      expect(outboxEntry).toBeDefined();
      expect(outboxEntry?.idempotencyKey).toBe('idem-123');
    });

    it('open and held cart items are untouched (product in cart stays even if deleted on server)', async () => {
      // Seed local product in Dexie
      await db.products.bulkAdd([
        { id: 1, name: 'Active Product', buyPrice: 50, sellPrice: 100 } as Product,
        { id: 2, name: 'Product Soon Deleted On Server', buyPrice: 40, sellPrice: 80 } as Product,
      ]);

      // Add product 2 to active open cart and held carts
      const cartItem: CartItem = {
        id: 2,
        cartItemId: 'item-uuid-1',
        name: 'Product Soon Deleted On Server',
        category: 'General',
        shopStock: 10,
        warehouseStock: 0,
        minStock: 2,
        qty: 3,
        price: 80,
        sellPrice: 80,
        buyPrice: 40,
        barcode: '2222',
      };
      const activeCashierCart: CartItem[] = [cartItem];

      const heldCart: HeldCart = {
        id: 'held-1',
        timestamp: Date.now(),
        cart: [cartItem],
        customer: null,
      };
      useStore.setState({ heldCarts: [heldCart] });
      await db.heldCarts.add(heldCart);

      expect(useStore.getState().heldCarts.length).toBe(1);
      expect(activeCashierCart.length).toBe(1);

      // Reconcile: Server has deleted product 2, only returns product 1
      const result = await reconcileProducts([
        { id: 1, name: 'Active Product', buyPrice: 50, sellPrice: 100 },
      ]);
      expect(result.success).toBe(true);

      // Product 2 was purged from Dexie products table
      expect(await db.products.get(2)).toBeUndefined();
      expect(await db.products.count()).toBe(1);

      // But per owner decision: Product in open cart is NOT removed from cart!
      // Cashier active cart is untouched
      expect(activeCashierCart.length).toBe(1);
      expect(activeCashierCart[0]?.id).toBe(2);
      expect(activeCashierCart[0]?.qty).toBe(3);

      // Held cart in Zustand and Dexie is also untouched
      const currentHeldCarts = useStore.getState().heldCarts;
      expect(currentHeldCarts.length).toBe(1);
      expect(currentHeldCarts[0]?.cart[0]?.id).toBe(2);
      const dexieHeldCart = await db.heldCarts.get('held-1');
      expect(dexieHeldCart).toBeDefined();
      expect(dexieHeldCart?.cart[0]?.id).toBe(2);
    });

    it('uses incremental diffing (bulkDelete + bulkAdd + bulkPut) without calling table.clear()', async () => {
      await reconcileProducts([
        { id: 1, name: 'Unchanged Prod', buyPriceCents: 5000, sellPriceCents: 10000 },
        { id: 2, name: 'Updated Prod', buyPriceCents: 4000, sellPriceCents: 8000 },
        { id: 3, name: 'Deleted Prod', buyPriceCents: 3000, sellPriceCents: 6000 },
      ]);

      const clearSpy = vi.spyOn(db.products, 'clear');
      const deleteSpy = vi.spyOn(db.products, 'bulkDelete');
      const addSpy = vi.spyOn(db.products, 'bulkAdd');
      const putSpy = vi.spyOn(db.products, 'bulkPut');

      // Reconcile: id 1 identical, id 2 changed sellPriceCents, id 3 removed, id 4 added
      const result = await reconcileProducts([
        { id: 1, name: 'Unchanged Prod', buyPriceCents: 5000, sellPriceCents: 10000 },
        { id: 2, name: 'Updated Prod', buyPriceCents: 4000, sellPriceCents: 9500 },
        { id: 4, name: 'Brand New Prod', buyPriceCents: 2000, sellPriceCents: 3500 },
      ]);

      expect(result.success).toBe(true);
      expect(clearSpy).not.toHaveBeenCalled();
      expect(deleteSpy).toHaveBeenCalledWith([3]);
      expect(addSpy).toHaveBeenCalledTimes(1);
      expect(addSpy.mock.calls[0]?.[0]).toHaveLength(1);
      expect(addSpy.mock.calls[0]?.[0]?.[0]?.id).toBe(4);
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect(putSpy.mock.calls[0]?.[0]).toHaveLength(1);
      expect(putSpy.mock.calls[0]?.[0]?.[0]?.id).toBe(2);

      expect(await db.products.count()).toBe(3);
      expect((await db.products.get(2))?.sellPrice).toBe(95);
      expect(await db.products.get(3)).toBeUndefined();
      expect((await db.products.get(4))?.name).toBe('Brand New Prod');
    });
  });
});
