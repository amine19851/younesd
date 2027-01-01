import { describe, it, expect, vi } from 'vitest';
import { useStore } from '../useStore';
import { Supplier } from '../../data/procurementTypes';
import { Product } from '../../shared/types';
import { enqueue } from '../../db/outbox';
import { syncEngine } from '../../core/sync/syncEngine';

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

  it('ingestOcrInvoice computes WAC across shop+warehouse, links supplierInvoiceId, merges duplicate lines, and updates supplier balance', async () => {
    vi.mocked(enqueue).mockClear();
    const { ingestOcrInvoice, setSuppliers, setProducts } = useStore.getState();
    await setSuppliers([
      {
        id: 'sup-wac',
        name: 'مورد الاختبار',
        debt: 1000,
        outstandingBalance: 1000,
        balanceCents: 100000,
      } as Supplier,
    ]);
    await setProducts([
      {
        id: 'prod-wac-1',
        barcode: 'WAC-001',
        name: 'منتج متعدد المخزون',
        shopStock: 10,
        warehouseStock: 0,
        buyPrice: 100,
        buyPriceCents: 10000,
        sellPrice: 150,
        sellPriceCents: 15000,
        minStock: 5,
        category: 'عام',
        salesHistory: [],
        expiryBatches: [],
      },
    ]);

    const res = await ingestOcrInvoice(
      [
        {
          productId: 'prod-wac-1',
          name: 'منتج متعدد المخزون',
          qty: 5,
          buyPrice: 200,
          sellPrice: 250,
          isNew: false,
        },
        {
          productId: 'prod-wac-1',
          name: 'منتج متعدد المخزون',
          qty: 5,
          buyPrice: 200,
          sellPrice: 250,
          isNew: false,
        },
      ],
      'sup-wac',
      2000,
      'INV-WAC-2026'
    );

    const state = useStore.getState();
    const updatedProd = state.products.find(p => p.id === 'prod-wac-1');
    // Step 1: (10*100 + 5*200)/15 = 133.33 -> Step 2: (15*133.33 + 5*200)/20 = 150
    expect(updatedProd?.buyPrice).toBe(150);
    // Combined quantities (10 in shop + 5 + 5 added = 20 total)
    expect((updatedProd?.shopStock || 0) + (updatedProd?.warehouseStock || 0)).toBe(20);

    // Supplier debt/balance updated optimistically
    const sup = state.suppliers.find(s => s.id === 'sup-wac');
    expect(sup?.balanceCents).toBe(300000);
    expect(sup?.debt).toBe(3000);

    // Enqueued /api/purchase-orders + /api/purchase + /api/supplier-invoices with stable PO ID & adjustments
    const enqueueCalls = vi.mocked(enqueue).mock.calls.map(c => c[0]);
    const poIdx = enqueueCalls.findIndex(op => op.endpoint === '/api/purchase-orders');
    const purIdx = enqueueCalls.findIndex(op => op.endpoint === '/api/purchase');
    const invIdx = enqueueCalls.findIndex(op => op.endpoint === '/api/supplier-invoices');
    expect(poIdx).toBeGreaterThanOrEqual(0);
    expect(purIdx).toBeGreaterThan(poIdx);
    expect(invIdx).toBeGreaterThan(purIdx);
    expect(res.newPO.id).not.toContain('PO-tmp_');

    const purchaseOp = enqueueCalls[purIdx];
    expect((purchaseOp?.payload as Record<string, unknown>)?.supplierInvoiceId).toBe(
      res.newInvoice.id
    );
    expect((purchaseOp?.payload as Record<string, unknown>)?.poId).toBe(res.newPO.id);

    // Wave 3 (OCR-BACKEND-360): purchase payload passes sellPrice & barcode atomically and new OCR items have wholesalePrice=0
    vi.mocked(enqueue).mockClear();
    await ingestOcrInvoice(
      [
        {
          productId: 'prod-wac-1',
          barcode: 'WAC-001',
          name: 'منتج متعدد المخزون',
          qty: 3,
          buyPrice: 180,
          sellPrice: 275,
          isNew: false,
        },
        {
          barcode: '6130009998887',
          name: 'حليب هامش بسيط',
          qty: 10,
          buyPrice: 95,
          sellPrice: 100,
          isNew: true,
        },
      ],
      'sup-wac',
      1490,
      'INV-W3-CHECK',
      { targetLocation: 'warehouse' }
    );
    const w3Calls = vi.mocked(enqueue).mock.calls.map(c => c[0]);
    const prodCreateOp = w3Calls.find(op => op.endpoint === '/api/products');
    const purOpW3 = w3Calls.find(op => op.endpoint === '/api/purchase');
    expect((prodCreateOp?.payload as Record<string, unknown>)?.wholesalePrice).toBe(0);
    expect((prodCreateOp?.payload as Record<string, unknown>)?.wholesalePriceCents).toBe(0);
    expect((purOpW3?.payload as Record<string, unknown>)?.location).toBe('warehouse');
    const purItems = (purOpW3?.payload as { products?: Array<Record<string, unknown>> })?.products;
    expect(purItems?.[0]?.sellPrice).toBe(275);
    expect(purItems?.[0]?.barcode).toBe('WAC-001');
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

  it('updateProductsDelta merges partial patches without wiping name, barcode, or prices', async () => {
    useStore.setState({
      products: [
        {
          id: 55,
          name: 'حليب كامل الدسم',
          barcode: '613005500',
          category: 'ألبان',
          shopStock: 12,
          warehouseStock: 30,
          minStock: 5,
          buyPrice: 90,
          buyPriceCents: 9000,
          sellPrice: 120,
          sellPriceCents: 12000,
          salesHistory: [],
          expiryBatches: [{ batchNo: 'L1', expiryDate: '2026-12-31', qty: 12 }],
          metadata: {},
        },
      ],
    });

    await useStore.getState().updateProductsDelta([
      {
        id: '55' as unknown as number,
        shopStock: 15,
        name: undefined,
      },
    ]);

    const updated = useStore.getState().products.find(p => String(p.id) === '55');
    expect(updated).toBeDefined();
    expect(updated?.shopStock).toBe(15);
    expect(updated?.name).toBe('حليب كامل الدسم');
    expect(updated?.barcode).toBe('613005500');
    expect(updated?.sellPrice).toBe(120);
    expect(updated?.sellPriceCents).toBe(12000);
    expect(updated?.buyPriceCents).toBe(9000);
    expect(updated?.expiryBatches).toHaveLength(1);
  });

  it('syncEngine.rollbackOutboxItem restores shopStock while preserving product identity fields', async () => {
    const fullProduct: Product = {
      id: 77,
      name: 'قهوة ممتازة',
      barcode: '613007700',
      category: 'مشروبات',
      shopStock: 8,
      warehouseStock: 20,
      minStock: 2,
      buyPrice: 400,
      buyPriceCents: 40000,
      sellPrice: 550,
      sellPriceCents: 55000,
      salesHistory: [],
      expiryBatches: [],
      metadata: {},
    };

    // Case A: legacy rollback payload containing only id and previousShopStock
    useStore.setState({ products: [{ ...fullProduct, shopStock: 5 }] });
    await syncEngine.rollbackOutboxItem({
      rollback: {
        type: 'checkout_optimistic',
        productRollbacks: [{ id: 77, previousShopStock: 8 }],
      },
    });
    const afterLegacyRollback = useStore.getState().products.find(p => String(p.id) === '77');
    expect(afterLegacyRollback?.shopStock).toBe(8);
    expect(afterLegacyRollback?.name).toBe('قهوة ممتازة');
    expect(afterLegacyRollback?.barcode).toBe('613007700');
    expect(afterLegacyRollback?.sellPriceCents).toBe(55000);

    // Case B: rollback after reload when store is empty, using embedded previousProduct snapshot
    useStore.setState({ products: [] });
    await syncEngine.rollbackOutboxItem({
      rollback: {
        type: 'checkout_optimistic',
        productRollbacks: [{ id: 77, previousShopStock: 10, previousProduct: fullProduct }],
      },
    });
    const afterSnapshotRollback = useStore.getState().products.find(p => String(p.id) === '77');
    expect(afterSnapshotRollback?.shopStock).toBe(10);
    expect(afterSnapshotRollback?.name).toBe('قهوة ممتازة');
    expect(afterSnapshotRollback?.sellPrice).toBe(550);
  });
});
