import { describe, it, expect, vi } from 'vitest';
import { useStore } from '../useStore';
import { Supplier } from '../../data/procurementTypes';
import { Product } from '../../shared/types';

vi.mock('../../db/database', () => ({
  db: {
    products: {
      toArray: vi.fn().mockResolvedValue([]),
      put: vi.fn().mockResolvedValue(true),
      delete: vi.fn().mockResolvedValue(true),
    },
    customers: { toArray: vi.fn().mockResolvedValue([]) },
    transactions: { toArray: vi.fn().mockResolvedValue([]) },
    ledger: { toArray: vi.fn().mockResolvedValue([]) },
    documents: { toArray: vi.fn().mockResolvedValue([]) },
    suppliers: { toArray: vi.fn().mockResolvedValue([]) },
    purchase_orders: { toArray: vi.fn().mockResolvedValue([]) },
    supplier_invoices: { toArray: vi.fn().mockResolvedValue([]) },
    draft_invoices: { toArray: vi.fn().mockResolvedValue([]) },
    heldCarts: {
      toArray: vi.fn().mockResolvedValue([]),
      clear: vi.fn().mockResolvedValue(true),
      bulkPut: vi.fn().mockResolvedValue(true),
    },
    fixedAssets: {
      toArray: vi.fn().mockResolvedValue([]),
      bulkPut: vi.fn().mockResolvedValue(true),
    },
    loans: { toArray: vi.fn().mockResolvedValue([]), bulkPut: vi.fn().mockResolvedValue(true) },
    expenses: { toArray: vi.fn().mockResolvedValue([]), bulkPut: vi.fn().mockResolvedValue(true) },
    expenseTemplates: {
      toArray: vi.fn().mockResolvedValue([]),
      bulkPut: vi.fn().mockResolvedValue(true),
    },
  },
}));

vi.mock('../../db/repositories/repository', () => ({
  safeClearAndBulkPut: vi.fn().mockResolvedValue(true),
  safeBulkPut: vi.fn().mockResolvedValue(true),
}));

vi.mock('../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(true),
}));

describe('useStore', () => {
  it('updates simple states correctly', () => {
    const { toggleTrainingMode, setUsers, updateSettings } = useStore.getState();

    const wasTraining = useStore.getState().isTrainingMode;
    toggleTrainingMode();
    expect(useStore.getState().isTrainingMode).toBe(!wasTraining);

    setUsers([{ id: '1', username: 'admin', pin: '0000', role: 'admin', name: 'Admin' }]);
    expect(useStore.getState().users.length).toBe(1);

    updateSettings({ allowNegativeStock: false, creditMarkupPct: 10 });
    expect(useStore.getState().settings.allowNegativeStock).toBe(false);
    expect(useStore.getState().settings.creditMarkupPct).toBe(10);
  });

  it('handles isDateLocked correctly', () => {
    const { updateSettings, isDateLocked } = useStore.getState();
    updateSettings({ lockDate: '2026-01-01' });

    expect(isDateLocked('2025-12-31')).toBe(true);
    expect(isDateLocked('2026-01-01')).toBe(true);
    expect(isDateLocked('2026-01-02')).toBe(false);

    updateSettings({ lockDate: undefined });
    expect(isDateLocked('2025-12-31')).toBe(false);
  });

  it('updates arrays using simple set functions', async () => {
    const {
      setFixedAssets,
      setLoans,
      setExpenses,
      setExpenseTemplates,
      setHeldCarts,
      setSupplierReturns,
    } = useStore.getState();

    await setFixedAssets([]);
    expect(useStore.getState().fixedAssets.length).toBe(0);

    await setLoans([]);
    expect(useStore.getState().loans.length).toBe(0);

    await setExpenses([]);
    expect(useStore.getState().expenses.length).toBe(0);

    await setExpenseTemplates([]);
    expect(useStore.getState().expenseTemplates.length).toBe(0);

    await setHeldCarts([]);
    expect(useStore.getState().heldCarts.length).toBe(0);

    await setSupplierReturns([]);
    expect(useStore.getState().supplierReturns.length).toBe(0);
  });

  it('updates async database backed collections', async () => {
    const {
      setProducts,
      setCustomers,
      setLedger,
      setDocuments,
      setTransactions,
      setSuppliers,
      setPurchaseOrders,
      setSupplierInvoices,
      setDraftInvoices,
    } = useStore.getState();

    await setProducts([]);
    expect(useStore.getState().products.length).toBe(0);

    await setCustomers([]);
    expect(useStore.getState().customers.length).toBe(0);

    await setLedger([]);
    expect(useStore.getState().ledger.length).toBe(0);

    await setDocuments([]);
    expect(useStore.getState().documents.length).toBe(0);

    await setTransactions([]);
    expect(useStore.getState().transactions.length).toBe(0);

    await setSuppliers([]);
    expect(useStore.getState().suppliers.length).toBe(0);

    await setPurchaseOrders([]);
    expect(useStore.getState().purchaseOrders.length).toBe(0);

    await setSupplierInvoices([]);
    expect(useStore.getState().supplierInvoices.length).toBe(0);

    await setDraftInvoices([]);
    expect(useStore.getState().draftInvoices.length).toBe(0);
  });

  it('handles ingestOcrInvoice errors', async () => {
    const { ingestOcrInvoice, setSuppliers } = useStore.getState();
    await setSuppliers([]);
    await expect(ingestOcrInvoice([], '', 0)).rejects.toThrow('supplierId is missing');
    await expect(ingestOcrInvoice([], '1', 0)).rejects.toThrow('does not exist in local state');
  });

  it('handles ingestOcrInvoice success', async () => {
    const { ingestOcrInvoice, setSuppliers, setProducts } = useStore.getState();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await setSuppliers([{ id: 's1', name: 'Supplier' } as any]);
    await setProducts([
      {
        id: 'p1',
        barcode: '123',
        name: 'P1',
        warehouseStock: 10,
        buyPrice: 5,
        sellPrice: 10,
        shopStock: 0,
        minStock: 0,
        category: '',
        salesHistory: [],
        expiryBatches: [],
      },
    ]);

    await ingestOcrInvoice(
      [
        {
          barcode: '123',
          name: 'P1',
          qty: 5,
          buyPrice: 8,
          sellPrice: 12,
          expiryDate: '2026-01-01',
        },
        {
          name: 'P2',
          qty: 10,
          buyPrice: 10,
          sellPrice: 15,
          isNew: true,
        },
      ],
      's1',
      100,
      'INV-1'
    );

    const state = useStore.getState();
    expect(state.purchaseOrders.length).toBeGreaterThan(0);
    expect(state.supplierInvoices.length).toBeGreaterThan(0);

    // Test missing supplier error
    await expect(ingestOcrInvoice([], 'unknown-supplier', 100, 'INV-2')).rejects.toThrow();
  });

  it('handles setSuppliers correctly', async () => {
    const { setSuppliers } = useStore.getState();
    await setSuppliers([
      {
        id: 's2',
        name: 'Supplier 2',
        phone: '123',
        address: '',
        nif: '',
        nis: '',
        rc: '',
        articleNo: '',
        debt: 0,
        creditLimit: 0,
        company: '',
        category: '',
        phoneSecondary: '',
        marketRegion: '',
        ccp: '',
        rib: '',
        lastSupply: '',
        regDate: '',
      } as Supplier,
    ]);

    expect(useStore.getState().suppliers.find(s => s.id === 's2')).toBeDefined();
  });

  it('upserts and removes products correctly', async () => {
    useStore.setState({ products: [] });
    const { upsertProduct, removeProduct } = useStore.getState();

    // 1. upsert a new product
    await upsertProduct({
      id: 'prod1',
      name: 'Test Product',
      price: 100,
      stock: 50,
      category: 'General',
      barcode: '123',
    } as unknown as Product);

    let products = useStore.getState().products;
    expect(products.length).toBe(1);
    expect(products[0]?.name).toBe('Test Product');

    // 2. update existing product
    await upsertProduct({
      id: 'prod1',
      name: 'Updated Product',
      price: 150,
      stock: 40,
      category: 'General',
      barcode: '123',
    } as unknown as Product);

    products = useStore.getState().products;
    expect(products.length).toBe(1);
    expect(products[0]?.name).toBe('Updated Product');

    // 3. remove product
    await removeProduct('prod1');
    products = useStore.getState().products;
    expect(products.length).toBe(0);
  });
});
