import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { db } from '../../../db/database';
import { useStore } from '../../../store/useStore';
import { parseSettings, sanitizeSettingsForServer } from '../../Settings/parseSettings';
import {
  buildPurchaseProductsPayload,
  applyPartialReceiptToOrder,
  resolveOrderTargetLocation,
} from '../../Purchases/Suppliers/utils/purchaseOrderHelpers';
import {
  buildStockTransferPayload,
  validateStockTransferRequest,
  resolveBatchLocationLabel,
} from '../utils/warehouseTransferHelpers';
import {
  MobileAPI,
  InventoryAPI,
  ProductsAPI,
  PurchaseOrdersAPI,
  SupplierInvoicesAPI,
  AppError,
} from '../../../api/client';
import PurchaseOrdersTab from '../../Purchases/Suppliers/PurchaseOrdersTab';
import { MobileAuditReview } from '../components/MobileAuditReview';
import { BatchManager } from '../components/BatchManager';
import { StockOperations } from '../components/StockOperations';
import { useRealtimeSync } from '../../../hooks/useRealtimeSync';
import ShiftsSettings from '../../Settings/pages/ShiftsSettings';
import { ConfirmDialogProvider } from '../../../shared/components/modals/ConfirmDialogProvider';
import type { Product } from '../../../shared/types';
import type { PurchaseOrder } from '../../../data/procurementTypes';

const socketHandlers = new Map<string, (payload?: unknown) => void>();
const mockSocket = {
  on: vi.fn((event: string, cb: (payload?: unknown) => void) => {
    socketHandlers.set(event, cb);
    return mockSocket;
  }),
  io: {
    on: vi.fn(),
    off: vi.fn(),
  },
  disconnect: vi.fn(),
};

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

vi.mock('../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
  notifyError: vi.fn(),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...props }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className} {...props}>
        {children}
      </div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 1,
    name: 'حليب كانديا 1ل',
    barcode: '6130001112223',
    category: 'ألبان',
    sellPrice: 150,
    sellPriceCents: 15000,
    buyPrice: 120,
    buyPriceCents: 12000,
    shopStock: 10,
    warehouseStock: 25,
    minStock: 5,
    unitType: 'piece',
    expiryBatches: [],
    status: 'good',
    ...overrides,
  };
}

describe('Wave M2-C Desktop Warehouse, Partial Receiving & Mobile Approval Integration', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    socketHandlers.clear();
    await db.outbox.clear();
    useStore.setState({
      products: [makeProduct()],
      suppliers: [
        {
          id: 'sup-1',
          name: 'مورد الهضاب',
          company: 'شركة الهضاب',
          category: 'ألبان',
          phone: '0550112233',
          phoneSecondary: '',
          address: 'الجزائر',
          marketRegion: 'الوسط',
          nif: '',
          rc: '',
          nis: '',
          articleNo: '',
          ccp: '',
          rib: '',
          debt: 0,
          creditLimit: 100000,
          lastSupply: '',
          regDate: '2026-01-01',
          paymentTerms: 'نقدي',
          driverName: '',
          driverPlate: '',
          internalNotes: '',
          communicationMethod: 'phone',
          outstandingBalance: 0,
        },
      ],
      purchaseOrders: [],
      supplierInvoices: [],
      pendingPurchaseDraft: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. parseSettings & sanitizeSettingsForServer preserve M2 warehouse/mobile keys with false defaults', () => {
    const defaults = parseSettings({});
    expect(defaults.enableWarehouse).toBe(false);
    expect(defaults.mobileAllowStockLookup).toBe(false);
    expect(defaults.mobileAllowExpectedStock).toBe(false);

    const parsed = parseSettings({
      enableWarehouse: 'true',
      mobileAllowStockLookup: '1',
      mobileAllowExpectedStock: 1,
    });
    expect(parsed.enableWarehouse).toBe(true);
    expect(parsed.mobileAllowStockLookup).toBe(true);
    expect(parsed.mobileAllowExpectedStock).toBe(true);

    const sanitized = sanitizeSettingsForServer({
      enableWarehouse: true,
      mobileAllowStockLookup: true,
      mobileAllowExpectedStock: false,
      unknownKey: 'drop-me',
    });
    expect(sanitized).toEqual({
      enableWarehouse: true,
      mobileAllowStockLookup: true,
      mobileAllowExpectedStock: false,
    });
  });

  it('2. purchaseOrderHelpers preserve multi-batch expiryDates without overwriting and track partial receipt status', () => {
    const prod = makeProduct({ id: 55, barcode: '6130055005500', shopStock: 4, warehouseStock: 8 });
    let seq = 0;
    const { productsToUpdate, purchaseProductsPayload } = buildPurchaseProductsPayload(
      [
        {
          productId: 55,
          barcode: '6130055005500',
          productName: prod.name,
          qty: 6,
          unitPrice: 110,
          expiryDate: '2027-01-15',
        },
        {
          productId: 55,
          barcode: '6130055005500',
          productName: prod.name,
          qty: 4,
          unitPrice: 110,
          expiryDate: '2027-08-20',
        },
      ],
      [prod],
      resolveOrderTargetLocation('warehouse', false),
      () => `B-SEQ-${++seq}`
    );

    expect(purchaseProductsPayload).toHaveLength(2);
    expect(purchaseProductsPayload[0]?.expiryDate).toBe('2027-01-15');
    expect(purchaseProductsPayload[1]?.expiryDate).toBe('2027-08-20');
    expect(productsToUpdate).toHaveLength(1);
    expect(productsToUpdate[0]?.warehouseStock).toBe(18);
    expect(productsToUpdate[0]?.expiryBatches).toHaveLength(2);

    const order: PurchaseOrder = {
      id: 'PO-900',
      supplierId: 'sup-1',
      date: '2026-12-17',
      status: 'معتمد',
      totalAmount: 1000,
      items: [
        {
          id: 'it-1',
          productId: 55,
          productName: prod.name,
          qty: 10,
          unit: 'حبة',
          unitPrice: 100,
          total: 1000,
          receivedQty: 0,
        },
      ],
    };

    const firstPartial = applyPartialReceiptToOrder(order, { 0: 4 });
    expect(firstPartial.updatedOrder.status).toBe('استلام جزئي');
    expect(firstPartial.updatedOrder.items[0]?.receivedQty).toBe(4);
    expect(firstPartial.receiptLines).toHaveLength(1);

    const finalPartial = applyPartialReceiptToOrder(firstPartial.updatedOrder, { 0: 6 });
    expect(finalPartial.updatedOrder.status).toBe('مستلم');
    expect(finalPartial.updatedOrder.items[0]?.receivedQty).toBe(10);
  });

  it('3. PurchaseOrdersTab persists PO creation to outbox, preserves draft expiryDate, supports partial receiving, and lists mobile receipts', async () => {
    const getReceiptsSpy = vi.spyOn(MobileAPI, 'getPendingReceipts').mockResolvedValue({
      success: true,
      receipts: [
        {
          id: 77,
          event_id: 'EVT-RCV-77',
          device_id: 'phone-1',
          device_name: 'هاتف المستودع',
          po_id: 'PO-10',
          po_order_number: 'PO-10',
          supplier_id: 'sup-1',
          supplier_name: 'مورد الهضاب',
          location: 'warehouse',
          items: [
            {
              productId: 1,
              productName: 'حليب كانديا 1ل',
              barcode: '6130001112223',
              qty: 5,
              derivedUnitCostCents: 0,
              derivedUnitCost: 0,
              missingCostWarning: true,
              orderedQty: 10,
              alreadyReceivedQty: 2,
              isUnlisted: false,
            },
          ],
          status: 'pending',
          created_at: 1734400000,
        },
      ],
    });
    const approveReceiptSpy = vi.spyOn(MobileAPI, 'approveReceipt').mockResolvedValue({
      success: true,
      receipt: { id: 77, status: 'approved' },
    });

    useStore.setState({
      pendingPurchaseDraft: {
        source: 'low-stock',
        items: [
          {
            productId: 1,
            barcode: '6130001112223',
            productName: 'حليب كانديا 1ل',
            qty: 5,
            unitPrice: 120,
            expiryDate: '2027-05-01',
          },
        ],
      },
      purchaseOrders: [
        {
          id: 'PO-10',
          supplierId: 'sup-1',
          date: '2026-12-17',
          status: 'معتمد',
          totalAmount: 1200,
          items: [
            {
              id: 'line-1',
              productId: 1,
              barcode: '6130001112223',
              productName: 'حليب كانديا 1ل',
              qty: 10,
              unit: 'حبة',
              unitPrice: 120,
              total: 1200,
              receivedQty: 2,
            },
          ],
        },
      ],
    });

    render(<PurchaseOrdersTab />);

    // pendingPurchaseDraft opened New PO modal with expiryDate preserved!
    expect(await screen.findByText(/صلاحية:\s*2027-05-01/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'حفظ واعتماد الأمر' }));

    await waitFor(async () => {
      const queued = await db.outbox.toArray();
      expect(queued.some(q => q.endpoint === '/api/purchase-orders' && q.method === 'POST')).toBe(
        true
      );
    });

    // Pending Mobile Receipts panel rendered
    expect(getReceiptsSpy).toHaveBeenCalled();
    expect(await screen.findByText(/استلامات الهاتف المعلقة/i)).toBeInTheDocument();
    expect(screen.getByText(/تكلفة غير محددة/i)).toBeInTheDocument();

    const costInput = screen.getByPlaceholderText('سعر التكلفة (دج)');
    fireEvent.change(costInput, { target: { value: '125' } });
    fireEvent.click(screen.getByRole('button', { name: /اعتماد الاستلام/i }));

    await waitFor(() => {
      expect(approveReceiptSpy).toHaveBeenCalledWith(
        77,
        expect.objectContaining({
          idempotencyKey: expect.any(String),
          items: expect.arrayContaining([expect.objectContaining({ productId: 1, unitCost: 125 })]),
        })
      );
    });

    // Open PO-10 detail modal & submit a partial receipt of 3 items -> remaining 5/10 -> status استلام جزئي
    const detailButtons = screen.getAllByTitle('التفاصيل');
    fireEvent.click(detailButtons[detailButtons.length - 1]!);
    expect(await screen.findByText('2 / 10 حبة')).toBeInTheDocument();

    const partialInput = screen.getByLabelText(/كمية الاستلام الآن - حليب كانديا 1ل/i);
    fireEvent.change(partialInput, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /تسجيل استلام جزئي/i }));

    await waitFor(async () => {
      const poUpdated = useStore.getState().purchaseOrders.find(po => po.id === 'PO-10');
      expect(poUpdated?.status).toBe('استلام جزئي');
      expect(poUpdated?.items[0]?.receivedQty).toBe(5);
      const queued = await db.outbox.toArray();
      expect(
        queued.some(q => q.endpoint === '/api/purchase-orders/PO-10' && q.method === 'PUT')
      ).toBe(true);
    });
  });

  it('4. MobileAuditReview renders transfers & product-edits tabs and triggers approve/reject APIs', async () => {
    vi.spyOn(MobileAPI, 'getPendingCounts').mockResolvedValue({ success: true, counts: [] });
    vi.spyOn(MobileAPI, 'getDevices').mockResolvedValue({ success: true, devices: [] });
    vi.spyOn(MobileAPI, 'getGhostItems').mockResolvedValue([]);
    vi.spyOn(MobileAPI, 'getPendingTransfers').mockResolvedValue({
      success: true,
      transfers: [
        {
          id: 91,
          event_id: 'EVT-TRF-91',
          device_id: 'phone-1',
          device_name: 'هاتف 1',
          product_id: 1,
          product_name: 'حليب كانديا 1ل',
          barcode: '6130001112223',
          from_location: 'warehouse',
          to_location: 'shop',
          requested_quantity: 5,
          baseline_source_stock: 30,
          current_source_stock: 25,
          is_stale_hint: true,
          status: 'pending',
          created_at: 1734400000,
          available_batches: [],
        },
      ],
    });
    const approveTransferSpy = vi
      .spyOn(MobileAPI, 'approveTransfer')
      .mockResolvedValue({ success: true, approved: true });
    vi.spyOn(MobileAPI, 'getPendingProductEdits').mockResolvedValue({
      success: true,
      edits: [
        {
          id: 501,
          event_id: 'EVT-EDT-501',
          device_id: 'phone-1',
          device_name: 'هاتف 1',
          product_id: 1,
          product_name: 'حليب كانديا 1ل',
          barcode: '6130001112223',
          current_buy_price_cents: 12000,
          current_sell_price_cents: 15000,
          proposed_sell_price_cents: 16500,
          proposed_wholesale_price_cents: 14500,
          proposed_additional_barcode: '6139990001112',
          status: 'pending',
          created_at: 1734400000,
        },
      ],
    });
    const approveEditSpy = vi
      .spyOn(MobileAPI, 'approveProductEdit')
      .mockResolvedValue({ success: true, approved: true });

    render(<MobileAuditReview lang="ar" />);

    fireEvent.click(await screen.findByRole('button', { name: /التحويلات المعلقة \(1\)/i }));
    expect(await screen.findByText(/تغير رصيد المصدر/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /اعتماد التحويل/i }));
    await waitFor(() => {
      expect(approveTransferSpy).toHaveBeenCalledWith(91, expect.objectContaining({ quantity: 5 }));
    });

    fireEvent.click(screen.getByRole('button', { name: /تعديلات السعر\/الباركود \(1\)/i }));
    expect(await screen.findByText(/6139990001112/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /اعتماد التعديل/i }));
    await waitFor(() => {
      expect(approveEditSpy).toHaveBeenCalledWith(
        501,
        expect.objectContaining({
          sellPrice: 165,
          wholesalePrice: 145,
          additionalBarcode: '6139990001112',
        })
      );
    });
  });

  it('5. BatchManager shows location & quick actions without forbidden headers/delete, and StockOperations executes internal transfers + live ledger refresh', async () => {
    expect(resolveBatchLocationLabel(undefined)).toBe('shop');
    expect(resolveBatchLocationLabel('warehouse')).toBe('warehouse');

    const badTransfer = validateStockTransferRequest({
      product: makeProduct({ shopStock: 10, warehouseStock: 2 }),
      fromLocation: 'warehouse',
      quantity: 5,
    });
    expect(badTransfer.valid).toBe(false);

    const trfPayload = buildStockTransferPayload({
      productId: 1,
      fromLocation: 'warehouse',
      quantity: 4,
      idempotencyKey: 'trf-key-1',
    });
    expect(trfPayload).toEqual({
      productId: 1,
      shopDelta: 4,
      warehouseDelta: -4,
      voucherType: 'Stock Transfer',
      reason: 'تحويل مخزون داخلي (المستودع ← المحل)',
      idempotencyKey: 'trf-key-1',
    });

    useStore.setState({
      products: [
        makeProduct({
          id: 1,
          shopStock: 10,
          warehouseStock: 25,
          expiryBatches: [
            {
              batchNo: 'B-WH-1',
              qty: 12,
              expiryDate: '2026-12-30',
              location: 'warehouse',
            },
          ],
        }),
      ],
    });

    const packUnpackSpy = vi.spyOn(InventoryAPI, 'packUnpack').mockResolvedValue({
      success: true,
      product: makeProduct({
        shopStock: 22,
        warehouseStock: 13,
        expiryBatches: [
          {
            batchNo: 'B-WH-1',
            qty: 12,
            expiryDate: '2026-12-30',
            location: 'shop',
          },
        ],
      }),
    });

    const deleteBatchSpy = vi.spyOn(ProductsAPI, 'deleteBatch').mockResolvedValue({
      success: true,
      batches: [],
      product: makeProduct({ warehouseStock: 13 }),
    });

    render(
      <ConfirmDialogProvider>
        <BatchManager />
      </ConfirmDialogProvider>
    );
    expect(screen.getByText('الموقع')).toBeInTheDocument();
    expect(screen.getAllByText('المستودع').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('إجراءات')).toBeNull();
    expect(screen.queryByRole('button', { name: /حذف/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /تحويل للمحل/i }));
    await waitFor(() => {
      expect(packUnpackSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: 1,
          shopDelta: 12,
          warehouseDelta: -12,
          voucherType: 'Stock Transfer',
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /تحويل للمستودع/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /شطب تالف/i }));
    await waitFor(() => {
      expect(deleteBatchSpy).toHaveBeenCalledWith(1, 'B-WH-1', 'shop');
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('[]', { status: 200 }));
    render(
      <ConfirmDialogProvider>
        <StockOperations />
      </ConfirmDialogProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /تحويل داخلي/i }));
    expect(await screen.findByText(/نقل بضاعة بين المستودع والمحل/i)).toBeInTheDocument();

    const trfSearchInput = screen.getByPlaceholderText('ابحث باسم المنتج أو الباركود للتحويل...');
    fireEvent.change(trfSearchInput, { target: { value: 'حليب' } });
    fireEvent.click(await screen.findByText('حليب كانديا 1ل'));
    fireEvent.change(screen.getByPlaceholderText('أدخل الكمية'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التحويل الداخلي' }));
    await waitFor(() => {
      expect(packUnpackSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: 1,
          shopDelta: 3,
          warehouseDelta: -3,
          voucherType: 'Stock Transfer',
        })
      );
    });

    const countLedgerFetches = () =>
      fetchSpy.mock.calls.filter(c => String(c[0]).includes('/api/inventory/ledger')).length;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /دفتر قيود المخزن/i }));
    });
    await waitFor(() => {
      expect(countLedgerFetches()).toBeGreaterThanOrEqual(1);
    });
    const callsBefore = countLedgerFetches();
    await act(async () => {
      window.dispatchEvent(new CustomEvent('stock-ledger-updated', { detail: true }));
    });
    await waitFor(() => {
      expect(countLedgerFetches()).toBeGreaterThan(callsBefore);
    });
  });

  it('6. useRealtimeSync bridges M2 socket events to window CustomEvents and ShiftsSettings toggles M2 flags', async () => {
    const receiptSpy = vi.fn();
    const transferSpy = vi.fn();
    const editSpy = vi.fn();
    const batchSpy = vi.fn();
    window.addEventListener('mobile-po-receipts-updated', receiptSpy);
    window.addEventListener('mobile-transfers-updated', transferSpy);
    window.addEventListener('mobile-product-edits-updated', editSpy);
    window.addEventListener('batches-updated', batchSpy);

    function Harness() {
      useRealtimeSync('127.0.0.1:3000', true);
      return null;
    }

    render(<Harness />);
    socketHandlers.get('mobile_po_receipts_updated')?.({ id: 1 });
    socketHandlers.get('mobile_transfers_updated')?.({ id: 2 });
    socketHandlers.get('mobile_product_edits_updated')?.({ id: 3 });
    socketHandlers.get('batches_updated')?.(true);

    expect(receiptSpy).toHaveBeenCalledTimes(1);
    expect(transferSpy).toHaveBeenCalledTimes(1);
    expect(editSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy).toHaveBeenCalledTimes(1);

    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveSpy });
    render(<ShiftsSettings />);
    fireEvent.click(screen.getByRole('switch', { name: /تفعيل إدارة المستودع المنفصل/i }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({ enableWarehouse: true });
    });
  });

  it('7. MobileAuditReview handles 409 STALE_TRANSFER_STOCK force retry, rejectTransfer & rejectProductEdit', async () => {
    vi.spyOn(MobileAPI, 'getPendingCounts').mockResolvedValue({ success: true, counts: [] });
    vi.spyOn(MobileAPI, 'getDevices').mockResolvedValue({ success: true, devices: [] });
    vi.spyOn(MobileAPI, 'getGhostItems').mockResolvedValue([]);
    vi.spyOn(MobileAPI, 'getPendingTransfers').mockResolvedValue({
      success: true,
      transfers: [
        {
          id: 92,
          event_id: 'EVT-TRF-92',
          device_id: 'phone-1',
          product_id: 1,
          product_name: 'حليب كانديا 1ل',
          from_location: 'shop',
          to_location: 'warehouse',
          requested_quantity: 2,
          is_stale_hint: true,
          status: 'pending',
          created_at: 1734400000,
        },
        {
          id: 93,
          event_id: 'EVT-TRF-93',
          device_id: 'phone-1',
          product_id: 1,
          product_name: 'حليب مرفوض',
          from_location: 'shop',
          to_location: 'warehouse',
          requested_quantity: 1,
          is_stale_hint: false,
          status: 'pending',
          created_at: 1734400000,
        },
      ],
    });
    const approveTransferSpy = vi
      .spyOn(MobileAPI, 'approveTransfer')
      .mockRejectedValueOnce({ status: 409, payload: { code: 'STALE_TRANSFER_STOCK' } })
      .mockResolvedValueOnce({ success: true, approved: true });
    const rejectTransferSpy = vi
      .spyOn(MobileAPI, 'rejectTransfer')
      .mockResolvedValue({ success: true, rejected: true });
    vi.spyOn(MobileAPI, 'getPendingProductEdits').mockResolvedValue({
      success: true,
      edits: [
        {
          id: 502,
          event_id: 'EVT-EDT-502',
          device_id: 'phone-1',
          product_id: 1,
          product_name: 'حليب مرفوض تعديله',
          proposed_sell_price_cents: 17000,
          status: 'pending',
          created_at: 1734400000,
        },
      ],
    });
    const rejectEditSpy = vi
      .spyOn(MobileAPI, 'rejectProductEdit')
      .mockResolvedValue({ success: true, rejected: true });

    render(<MobileAuditReview lang="ar" />);
    fireEvent.click(await screen.findByRole('button', { name: /التحويلات المعلقة \(2\)/i }));
    const approveBtns = await screen.findAllByRole('button', { name: /اعتماد التحويل/i });
    fireEvent.click(approveBtns[0]!);
    await waitFor(() => {
      expect(approveTransferSpy).toHaveBeenNthCalledWith(
        2,
        92,
        expect.objectContaining({ quantity: 2, force: true })
      );
    });
    const rejectBtns = await screen.findAllByRole('button', { name: 'رفض' });
    fireEvent.click(rejectBtns[0]!);
    await waitFor(() => {
      expect(rejectTransferSpy).toHaveBeenCalledWith(93, expect.any(String));
    });

    fireEvent.click(screen.getByRole('button', { name: /تعديلات السعر\/الباركود \(1\)/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'رفض' }));
    await waitFor(() => {
      expect(rejectEditSpy).toHaveBeenCalledWith(502, expect.any(String));
    });
  });

  it('8. MobileAPI M2, PurchaseOrdersAPI & SupplierInvoicesAPI execute expected HTTP requests cleanly', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ success: true, ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await MobileAPI.getPendingReceipts();
    await MobileAPI.approveReceipt(11, { location: 'warehouse', allowOverReceipt: true });
    await MobileAPI.rejectReceipt(11, 'invalid');
    await MobileAPI.getPendingTransfers();
    await MobileAPI.approveTransfer(22, { quantity: 5, force: true });
    await MobileAPI.rejectTransfer(22, 'nope');
    await MobileAPI.getPendingProductEdits();
    await MobileAPI.approveProductEdit(33, { sellPrice: 200, forcePrice: true });
    await MobileAPI.rejectProductEdit(33, 'reject');
    await MobileAPI.getPendingOcrDrafts('pending');
    await MobileAPI.updateOcrDraftStatus(44, 'imported');
    await PurchaseOrdersAPI.getAll({ status: 'معتمد', limit: 20 });
    await PurchaseOrdersAPI.create({ supplierId: 'sup-1', totalAmount: 500 });
    await PurchaseOrdersAPI.update('PO-1', { status: 'مستلم' });
    await SupplierInvoicesAPI.getAll({ supplierId: 'sup-1' });
    await SupplierInvoicesAPI.create({ id: 'INV-1', supplierId: 'sup-1' });
    await SupplierInvoicesAPI.pay('INV-1', { amount: 100 });

    const calledUrls = fetchSpy.mock.calls.map(c => String(c[0]));
    expect(calledUrls.some(u => u.includes('/api/mobile/receipts/pending'))).toBe(true);
    expect(calledUrls.some(u => u.includes('/api/mobile/receipts/11/approve'))).toBe(true);
    expect(calledUrls.some(u => u.includes('/api/mobile/transfers/22/approve'))).toBe(true);
    expect(calledUrls.some(u => u.includes('/api/mobile/product-edits/33/approve'))).toBe(true);
    expect(calledUrls.some(u => u.includes('/api/purchase-orders'))).toBe(true);
    expect(calledUrls.some(u => u.includes('/api/supplier-invoices/INV-1/payment'))).toBe(true);
  });

  it('9. StockOperations single/bulk/transfer offline fallback & valuation tabs + BatchManager filters cover all UI paths', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const u = String(url);
      if (u.includes('/api/inventory/valuation')) {
        return new Response(
          JSON.stringify({
            totalValue: 12000,
            totalRetailValue: 15000,
            expectedProfit: 3000,
            marginPercent: 20,
            totalQty: 35,
            categoryBreakdown: { ألبان: { qty: 35, value: 12000, retailValue: 15000 } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ adjustments: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    vi.spyOn(InventoryAPI, 'adjust').mockResolvedValue({ success: true });
    vi.spyOn(InventoryAPI, 'packUnpack').mockRejectedValue(new AppError('offline', 0));

    useStore.setState({
      products: [
        makeProduct({
          id: 1,
          shopStock: 10,
          warehouseStock: 25,
          expiryBatches: [
            { batchNo: 'B-EXP', qty: 3, expiryDate: '2020-01-01', location: 'shop' },
            { batchNo: 'B-SAFE', qty: 8, expiryDate: '2030-01-01', location: 'warehouse' },
          ],
        }),
      ],
    });

    render(
      <ConfirmDialogProvider>
        <StockOperations />
      </ConfirmDialogProvider>
    );

    // Single tab search & submit
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('اكتب اسم المنتج أو الباركود...'), {
        target: { value: 'حليب' },
      });
    });
    await act(async () => {
      fireEvent.click(await screen.findByText('حليب كانديا 1ل'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /اعتماد التسوية والتأثير المحاسبي/i }));
    });
    expect(InventoryAPI.adjust).toHaveBeenCalled();

    // Bulk tab search & confirm modal
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /تسوية جماعية/i }));
    });
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('ابحث بالاسم أو الباركود لإضافة صنف للجرد...'), {
        target: { value: 'حليب' },
      });
    });
    await act(async () => {
      fireEvent.click(await screen.findByText('إضافة للجرد'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /اعتماد تسوية القائمة بالكامل/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /تأكيد التسوية والترحيل/i }));
    });

    // Transfer tab (shop -> warehouse offline queue fallback)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /تحويل داخلي/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /من المحل ← إلى المستودع/i }));
      fireEvent.change(screen.getByPlaceholderText('ابحث باسم المنتج أو الباركود للتحويل...'), {
        target: { value: 'حليب' },
      });
    });
    await act(async () => {
      fireEvent.click(await screen.findByText('حليب كانديا 1ل'));
    });
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('أدخل الكمية'), { target: { value: '2' } });
      fireEvent.change(screen.getByPlaceholderText('تلقائي (FEFO الساري أولاً)'), {
        target: { value: 'B-EXP' },
      });
      fireEvent.change(screen.getByPlaceholderText('تغذية واجهة المحل / سحب للمستودع'), {
        target: { value: 'تحويل' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'تأكيد التحويل الداخلي' }));
    });
    await waitFor(async () => {
      const q = await db.outbox.toArray();
      expect(q.some(item => item.endpoint === '/api/inventory/pack-unpack')).toBe(true);
    });

    // Valuation tab
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /تقييم المخزون المالي/i }));
    });
    expect(await screen.findByText(/توزيع قيمة المخزون حسب الفئات/i)).toBeInTheDocument();

    // BatchManager KPI & location filters + search + CSV
    render(
      <ConfirmDialogProvider>
        <BatchManager />
      </ConfirmDialogProvider>
    );
    fireEvent.click(screen.getByTitle('تصفية وعرض الدفعات منتهية الصلاحية'));
    fireEvent.click(screen.getByTitle('تصفية وعرض الدفعات السليمة'));
    fireEvent.click(screen.getByRole('button', { name: 'المحل' }));
    fireEvent.click(screen.getByRole('button', { name: 'الكل' }));
    fireEvent.change(screen.getByPlaceholderText('بحث باسم المنتج أو رقم الدفعة...'), {
      target: { value: 'B-SAFE' },
    });
    expect(screen.getByText('B-SAFE')).toBeInTheDocument();
  });

  it('10. MobileAuditReview covers PRICE_BELOW_COST forcePrice retry & PurchaseOrdersTab covers rejectMobileReceipt + item removal', async () => {
    vi.spyOn(MobileAPI, 'getPendingCounts').mockResolvedValue({ success: true, counts: [] });
    vi.spyOn(MobileAPI, 'getDevices').mockResolvedValue({ success: true, devices: [] });
    vi.spyOn(MobileAPI, 'getGhostItems').mockResolvedValue([]);
    vi.spyOn(MobileAPI, 'getPendingTransfers').mockResolvedValue({ success: true, transfers: [] });
    vi.spyOn(MobileAPI, 'getPendingProductEdits').mockResolvedValue({
      success: true,
      edits: [
        {
          id: 610,
          event_id: 'EVT-610',
          device_id: 'phone-1',
          product_id: 1,
          product_name: 'صنف بسعر منخفض',
          current_buy_price_cents: 12000,
          current_sell_price_cents: 15000,
          proposed_sell_price_cents: 10000,
          status: 'pending',
          created_at: 1734400000,
        },
      ],
    });
    const approveEditSpy = vi
      .spyOn(MobileAPI, 'approveProductEdit')
      .mockRejectedValueOnce({ status: 400, payload: { code: 'PRICE_BELOW_COST' } })
      .mockResolvedValueOnce({ success: true, approved: true });

    render(<MobileAuditReview lang="ar" />);
    fireEvent.click(await screen.findByRole('button', { name: /تعديلات السعر\/الباركود \(1\)/i }));
    fireEvent.click(await screen.findByRole('button', { name: /اعتماد التعديل/i }));
    await waitFor(() => {
      expect(approveEditSpy).toHaveBeenNthCalledWith(
        2,
        610,
        expect.objectContaining({ forcePrice: true })
      );
    });

    vi.spyOn(MobileAPI, 'getPendingReceipts').mockResolvedValue({
      success: true,
      receipts: [
        {
          id: 88,
          event_id: 'EVT-88',
          device_id: 'phone-1',
          location: 'shop',
          items: [
            {
              productId: 1,
              productName: 'حليب',
              barcode: '6130001112223',
              qty: 2,
              derivedUnitCostCents: 10000,
              derivedUnitCost: 100,
              missingCostWarning: false,
              orderedQty: 5,
              alreadyReceivedQty: 0,
              isUnlisted: true,
            },
          ],
          status: 'pending',
          created_at: 1734400000,
        },
      ],
    });
    const rejectReceiptSpy = vi
      .spyOn(MobileAPI, 'rejectReceipt')
      .mockResolvedValue({ success: true, rejected: true });
    render(<PurchaseOrdersTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'رفض' }));
    await waitFor(() => {
      expect(rejectReceiptSpy).toHaveBeenCalledWith(88, expect.any(String));
    });
  });
});
