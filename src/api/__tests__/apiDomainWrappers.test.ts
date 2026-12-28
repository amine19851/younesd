import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  AppError,
  ProductsAPI,
  InventoryAPI,
  CustomersAPI,
  PosAPI,
  ReturnsAPI,
  cancelInvoiceApi,
  DocumentsAPI,
  PurchaseOrdersAPI,
  SupplierInvoicesAPI,
  LoyaltyAPI,
  PromotionsAPI,
} from '../client';

function createJsonFetchMock(payload: unknown = { success: true }) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null,
    },
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });
}

describe('API Domain Wrappers (client.ts & loyaltyPromoApi.ts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exercises LoyaltyAPI and PromotionsAPI endpoints with expected HTTP methods and URLs', async () => {
    const fetchMock = createJsonFetchMock({ success: true, promotions: [], entries: [] });
    vi.stubGlobal('fetch', fetchMock);

    await LoyaltyAPI.getPolicy();
    await LoyaltyAPI.getCustomerLedger(42, 25);
    await PromotionsAPI.getActive();
    await PromotionsAPI.getAll();
    await PromotionsAPI.create({ name: 'عرض رمضان', type: 'percent', percent: 10 });
    await PromotionsAPI.update('promo/1', { isActive: false });
    await PromotionsAPI.remove('promo/1');

    const calls = fetchMock.mock.calls.map(([url, init]) => [
      String(url),
      String((init as RequestInit)?.method || 'GET'),
    ]);
    expect(calls).toEqual([
      ['/api/loyalty/policy', 'GET'],
      ['/api/customers/42/loyalty-ledger?limit=25', 'GET'],
      ['/api/promotions/active', 'GET'],
      ['/api/promotions', 'GET'],
      ['/api/promotions', 'POST'],
      ['/api/promotions/promo%2F1', 'PUT'],
      ['/api/promotions/promo%2F1', 'DELETE'],
    ]);
  });

  it('exercises ProductsAPI CRUD, barcode lookup, bulk image fetch, and batch routes', async () => {
    const fetchMock = createJsonFetchMock({ success: true, found: true });
    vi.stubGlobal('fetch', fetchMock);

    await ProductsAPI.create({ name: 'حليب 1ل', sellPrice: 120 });
    await ProductsAPI.update(7, { sellPrice: 130 });
    await ProductsAPI.remove(7);
    await ProductsAPI.fetchTempImage('حليب', '613000111');
    await ProductsAPI.smartLookupBarcode('613000111', true);
    await ProductsAPI.smartLookupBarcode('613000111', false);
    await ProductsAPI.startBulkAutoFetchImages();
    await ProductsAPI.getBulkAutoFetchStatus();
    await ProductsAPI.cancelBulkAutoFetchImages();
    await ProductsAPI.bulkAutoCategorize();
    await ProductsAPI.getImage(7);
    await ProductsAPI.addBatch(7, {
      batchNo: 'B-01',
      expiryDate: '2027-01-01',
      qty: 12,
      location: 'warehouse',
    });
    await ProductsAPI.deleteBatch(7, 'B/01', 'shop');
    await ProductsAPI.deleteBatch(7, 'B02');

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContain('/api/products');
    expect(urls).toContain('/api/products/7');
    expect(urls).toContain('/api/products/smart-lookup-barcode?barcode=613000111&downloadImage=1');
    expect(urls).toContain('/api/products/smart-lookup-barcode?barcode=613000111&downloadImage=0');
    expect(urls).toContain('/api/products/bulk-auto-fetch-images');
    expect(urls).toContain('/api/products/bulk-auto-fetch-images/status');
    expect(urls).toContain('/api/products/bulk-auto-fetch-images/cancel');
    expect(urls).toContain('/api/products/bulk-auto-categorize');
    expect(urls).toContain('/api/products/7/image');
    expect(urls).toContain('/api/products/7/batches');
    expect(urls).toContain('/api/products/7/batches/B%2F01?location=shop');
    expect(urls).toContain('/api/products/7/batches/B02');
  });

  it('exercises InventoryAPI, CustomersAPI, and PosAPI wrappers cleanly', async () => {
    const fetchMock = createJsonFetchMock({ success: true, ip: '192.168.1.5' });
    vi.stubGlobal('fetch', fetchMock);

    await InventoryAPI.adjust({ productId: 1, delta: 5 });
    await InventoryAPI.packUnpack({ productId: 1, packs: 1 });
    await InventoryAPI.diagnose();
    await InventoryAPI.fix({ type: 'reconcile_stock' });
    await InventoryAPI.merge({ sourceId: 1, targetId: 2 });
    await InventoryAPI.purchase({ supplierId: 3, items: [] });

    await CustomersAPI.getAll();
    await CustomersAPI.getById(9);
    await CustomersAPI.create({ name: 'أحمد' });
    await CustomersAPI.update(9, { name: 'أحمد محدث' });
    await CustomersAPI.remove(9);
    await CustomersAPI.getLedger(9);
    await CustomersAPI.reconcile(9);
    await CustomersAPI.pay(9, { amountCents: 10000 });

    await PosAPI.checkout({ cart: [] });
    await PosAPI.quickReturn({ cart: [] });
    await PosAPI.exchange({ cart: [] });
    await PosAPI.heartbeat();
    await PosAPI.getIp();
    await PosAPI.scanBarcode('613111222');

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContain('/api/inventory/adjust');
    expect(urls).toContain('/api/system/doctor/fix');
    expect(urls).toContain('/api/customers/9/reconcile');
    expect(urls).toContain('/api/pos/exchange');
    expect(urls).toContain('/api/phone/barcode');
  });

  it('exercises ReturnsAPI, cancelInvoiceApi, DocumentsAPI, PurchaseOrdersAPI, and SupplierInvoicesAPI', async () => {
    const fetchMock = createJsonFetchMock({ success: true, id: 'DOC-1' });
    vi.stubGlobal('fetch', fetchMock);

    expect(() => cancelInvoiceApi('DOC-1', { idempotencyKey: '' })).toThrow(AppError);

    await ReturnsAPI.submitReturn({ originalDocId: 'DOC-1', items: [] });
    await cancelInvoiceApi('DOC/1', { idempotencyKey: 'idem-cancel-1', reason: 'خطأ كاشير' });
    await DocumentsAPI.getAll({
      limit: 50,
      type: 'sale',
      status: 'مكتمل',
      from: '2026-01-01',
      to: '2026-12-31',
      search: 'DOC',
    });
    const docObj = await DocumentsAPI.getById('DOC-1');
    expect(docObj.id).toBe('DOC-1');

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify([{ id: 'DOC-2', type: 'sale' }]),
    });
    const docFromArr = await DocumentsAPI.getById('DOC-2');
    expect(docFromArr.id).toBe('DOC-2');

    await PurchaseOrdersAPI.getAll({ status: 'open', supplierId: 'sup-1', limit: 20 });
    await PurchaseOrdersAPI.create({ supplierId: 'sup-1', items: [] });
    await PurchaseOrdersAPI.update('PO/1', { status: 'received' });

    await SupplierInvoicesAPI.getAll({ supplierId: 'sup-1', limit: 15 });
    await SupplierInvoicesAPI.create({ supplierId: 'sup-1', totalCents: 50000 });
    await SupplierInvoicesAPI.pay('INV/1', { amountCents: 50000 });

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toContain('/api/returns');
    expect(urls).toContain('/api/invoices/DOC%2F1/cancel');
    expect(urls).toContain('/api/purchase-orders/PO%2F1');
    expect(urls).toContain('/api/supplier-invoices/INV%2F1/payment');
  });
});
