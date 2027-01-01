import React, { useState, useEffect } from 'react';
import { notify, notifyError } from '../../../shared/notify';
import {
  buildPurchaseProductsPayload,
  applyPartialReceiptToOrder,
  serializePurchaseOrderForServer,
  resolveOrderTargetLocation,
} from './utils/purchaseOrderHelpers';
import { useStore, type AppState } from '../../../store/useStore';
import {
  Package,
  FileText,
  Plus,
  Search,
  CheckCircle2,
  Clock,
  Trash2,
  Printer,
  Camera,
  TrendingUp,
} from 'lucide-react';
import { Modal } from '../../../shared/components/Modal';
import { PurchaseOrderDetailModal } from './components/PurchaseOrderDetailModal';
import { InvoiceOCRModal, type ScanResponseData } from './components/InvoiceOCRModal';
import { PriceChangeAdjustmentModal } from './components/PriceChangeAdjustmentModal';
import { detectBuyPriceChanges, type PriceChangeItem } from './utils/priceChangeDetection';
import { calculateInvoiceDueDate } from './utils/supplierInvoiceUtils';
import { BarcodeLabelsModal } from '../../Inventory/components/labels/BarcodeLabelsModal';
import { formatDZD } from '../../../shared/utils/format';
import { warehouseEnabled } from '../../../shared/config/features';
import { sumMoney, lineTotal } from '../../../core/financial/money';
import { escapeHtml } from '../../../shared/utils/escapeHtml';
import type { Product } from '../../../shared/types';
import type {
  PurchaseOrder,
  PurchaseOrderItem,
  Supplier,
  SupplierInvoice,
} from '../../../data/procurementTypes';

import { uuid } from '../../../lib/uuid';
import {
  MobileAPI,
  ProductsAPI,
  AppError,
  type PendingOcrDraft,
  type PendingMobileReceipt,
} from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import { logger } from '../../../shared/utils/logger';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { parseBarcodeOrScale } from '../../../shared/utils/scaleBarcode';
import { posSounds } from '../../../shared/utils/audioUtils';

type NewPoItem = {
  productId?: string | number;
  barcode?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  expiryDate?: string;
};

type NewItemForm = {
  barcode: string;
  productName: string;
  qty: string;
  unitPrice: string;
  expiryDate: string;
};
export default function PurchaseOrdersTab({ _lang = 'ar' }: { _lang?: 'ar' | 'fr' }) {
  const purchaseOrders = useStore((state: AppState) => state.purchaseOrders) as PurchaseOrder[];
  const suppliers = useStore((state: AppState) => state.suppliers) as Supplier[];
  const setPurchaseOrders = useStore((state: AppState) => state.setPurchaseOrders);
  const supplierInvoices = useStore(
    (state: AppState) => state.supplierInvoices
  ) as SupplierInvoice[];
  const setSupplierInvoices = useStore((state: AppState) => state.setSupplierInvoices);
  const products = useStore((state: AppState) => state.products) as Product[];
  const updateProductsDelta = useStore((state: AppState) => state.updateProductsDelta);
  const pendingPurchaseDraft = useStore((state: AppState) => state.pendingPurchaseDraft);
  const clearPendingPurchaseDraft = useStore((state: AppState) => state.clearPendingPurchaseDraft);
  const settings = useStore((state: AppState) => state.settings);
  const enableWarehousePolicy = warehouseEnabled || Boolean(settings?.enableWarehouse);

  const [search, setSearch] = useState('');

  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isOcrModalOpen, setIsOcrModalOpen] = useState(false);
  const [phoneOcrDraft, setPhoneOcrDraft] = useState<ScanResponseData | null>(null);
  const [activeOcrDraftId, setActiveOcrDraftId] = useState<number | null>(null);
  const [pendingOcrDrafts, setPendingOcrDrafts] = useState<PendingOcrDraft[]>([]);
  const [showAllOcrDrafts, setShowAllOcrDrafts] = useState(false);
  const [pendingMobileReceipts, setPendingMobileReceipts] = useState<PendingMobileReceipt[]>([]);
  const [receiptCostOverrides, setReceiptCostOverrides] = useState<Record<string, string>>({});
  const [receiptSupplierOverrides, setReceiptSupplierOverrides] = useState<Record<number, string>>(
    {}
  );
  const [receiptAllowUnlisted, setReceiptAllowUnlisted] = useState<Record<number, boolean>>({});
  const [receiptProcessingId, setReceiptProcessingId] = useState<number | null>(null);
  const [newPoLocation, setNewPoLocation] = useState<'shop' | 'warehouse'>(() =>
    resolveOrderTargetLocation(undefined, enableWarehousePolicy)
  );
  const [selectedPoForDetail, setSelectedPoForDetail] = useState<PurchaseOrder | null>(null);

  const refreshPendingMobileReceipts = React.useCallback(async () => {
    if (typeof MobileAPI.getPendingReceipts !== 'function') return;
    try {
      const res = await MobileAPI.getPendingReceipts();
      if (res?.success && Array.isArray(res.receipts)) {
        setPendingMobileReceipts(res.receipts);
      }
    } catch {
      // non-fatal background fetch
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (typeof MobileAPI.getPendingReceipts !== 'function') return undefined;
    void MobileAPI.getPendingReceipts()
      .then(res => {
        if (active && res?.success && Array.isArray(res.receipts)) {
          setPendingMobileReceipts(res.receipts);
        }
      })
      .catch(() => {});
    const onReceiptsUpdated = () => {
      void refreshPendingMobileReceipts();
    };
    window.addEventListener('mobile-po-receipts-updated', onReceiptsUpdated);
    return () => {
      active = false;
      window.removeEventListener('mobile-po-receipts-updated', onReceiptsUpdated);
    };
  }, [refreshPendingMobileReceipts]);

  const refreshPendingOcrDrafts = React.useCallback(async () => {
    if (typeof MobileAPI.getPendingOcrDrafts !== 'function') return;
    try {
      const res = await MobileAPI.getPendingOcrDrafts('pending');
      if (res?.success && Array.isArray(res.drafts)) {
        setPendingOcrDrafts(res.drafts);
      }
    } catch {
      // non-fatal background fetch
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (typeof MobileAPI.getPendingOcrDrafts !== 'function') return undefined;
    void MobileAPI.getPendingOcrDrafts('pending')
      .then(res => {
        if (active && res?.success && Array.isArray(res.drafts)) {
          setPendingOcrDrafts(res.drafts);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const isOcrModalOpenRef = React.useRef(isOcrModalOpen);
  useEffect(() => {
    isOcrModalOpenRef.current = isOcrModalOpen;
  }, [isOcrModalOpen]);

  useEffect(() => {
    const handlePhoneOcrDraft = (event: Event) => {
      const detail = (event as CustomEvent<(ScanResponseData & { draftId?: number }) | undefined>)
        .detail;
      if (detail && Array.isArray(detail.products)) {
        void refreshPendingOcrDrafts();
        window.dispatchEvent(new CustomEvent('mobile-ocr-drafts-updated'));
        if (isOcrModalOpenRef.current) {
          notify.info(
            'وصلت مسودة فاتورة جديدة من الهاتف — حُفظت في قائمة الانتظار ريثما تكمل المراجعة الحالية.'
          );
          return;
        }
        setPhoneOcrDraft(detail);
        setActiveOcrDraftId(typeof detail.draftId === 'number' ? detail.draftId : null);
        setIsOcrModalOpen(true);
      }
    };
    window.addEventListener('phone_scan_ocr_invoice', handlePhoneOcrDraft);
    return () => window.removeEventListener('phone_scan_ocr_invoice', handlePhoneOcrDraft);
  }, [refreshPendingOcrDrafts]);
  const [newPoSupplier, setNewPoSupplier] = useState<string | number>(suppliers[0]?.id ?? '');
  const [newPoItems, setNewPoItems] = useState<NewPoItem[]>([]);
  const [newItemForm, setNewItemForm] = useState<NewItemForm>({
    barcode: '',
    productName: '',
    qty: '',
    unitPrice: '',
    expiryDate: '',
  });
  const [syncWithInventory, setSyncWithInventory] = useState(true);

  useEffect(() => {
    if (!pendingPurchaseDraft || pendingPurchaseDraft.items.length === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNewPoItems(
      pendingPurchaseDraft.items.map(item => ({
        ...(item.productId !== undefined ? { productId: item.productId } : {}),
        ...(item.barcode ? { barcode: item.barcode } : {}),
        ...(item.expiryDate ? { expiryDate: item.expiryDate } : {}),
        productName: item.productName,
        qty: Math.max(1, Number(item.qty) || 1),
        unitPrice: Math.max(0, Number(item.unitPrice) || 0),
      }))
    );
    setSyncWithInventory(true);
    setNewPoSupplier(prev => (prev !== '' && prev !== undefined ? prev : (suppliers[0]?.id ?? '')));
    setIsNewModalOpen(true);
    clearPendingPurchaseDraft?.();
  }, [pendingPurchaseDraft, suppliers, clearPendingPurchaseDraft]);

  // حالات مراقبة تغير الأسعار وحماية الهامش الربحي (P6)
  const [isPriceModalOpen, setIsPriceModalOpen] = useState(false);
  const [pendingPriceChanges, setPendingPriceChanges] = useState<PriceChangeItem[]>([]);
  const [isBarcodeLabelsModalOpen, setIsBarcodeLabelsModalOpen] = useState(false);
  const [labelsProductsToPrint, setLabelsProductsToPrint] = useState<Product[]>([]);

  // تطبيق تعديلات أسعار البيع الجديدة في المخزون
  const handleApplyPriceChanges = async (
    updatedItems: Array<{
      productId: string | number;
      newSellPrice: number;
      newBuyPrice: number;
      productName: string;
      barcode: string;
    }>,
    printShelfLabels?: boolean
  ) => {
    if (updatedItems.length === 0) {
      setIsPriceModalOpen(false);
      return;
    }

    const deltaProducts: Product[] = [];
    const labelsQueue: Product[] = [];

    for (const it of updatedItems) {
      const prod = products.find(p => String(p.id) === String(it.productId));
      if (prod) {
        const updated: Product = {
          ...prod,
          sellPrice: it.newSellPrice,
          sellPriceCents: Math.round(it.newSellPrice * 100),
          price: it.newSellPrice,
          buyPrice: it.newBuyPrice,
          buyPriceCents: Math.round(it.newBuyPrice * 100),
        };
        deltaProducts.push(updated);
        labelsQueue.push(updated);
      }
    }

    if (deltaProducts.length > 0) {
      await updateProductsDelta(deltaProducts);
      for (const updated of deltaProducts) {
        const payload = {
          ...updated,
          ...(updated.sellPrice <= updated.buyPrice ? { forcePrice: true } : {}),
        };
        try {
          const res = await ProductsAPI.update(updated.id, payload);
          if (res && res.product) {
            await updateProductsDelta([res.product]);
          }
        } catch (err) {
          if (err instanceof AppError && err.status === 0) {
            await enqueue({
              endpoint: `/api/products/${updated.id}`,
              method: 'PUT',
              payload,
              idempotencyKey: `PRICE-UPD-${updated.id}-${uuid()}`,
            });
          } else {
            logger.error('Failed to sync updated product prices:', err);
          }
        }
      }
      notify.success(
        `تم تحديث أسعار البيع لـ ${deltaProducts.length} أصناف بنجاح وحماية هامش الربح!`
      );
    }

    setIsPriceModalOpen(false);

    if (printShelfLabels && labelsQueue.length > 0) {
      setLabelsProductsToPrint(labelsQueue);
      setIsBarcodeLabelsModalOpen(true);
    }
  };

  // فحص الأصناف المعرضة لتآكل الهامش الربحي في المتجر
  const handleOpenPriceWatch = () => {
    const itemsToCheck: PriceChangeItem[] = [];

    products.forEach((prod: Product) => {
      if (prod.buyPrice > 0 && prod.sellPrice > 0) {
        const margin = prod.sellPrice - prod.buyPrice;
        const marginPct =
          prod.sellPrice > 0 ? Math.round((margin / prod.sellPrice) * 1000) / 10 : 0;
        if (marginPct < 12 || prod.buyPrice >= prod.sellPrice) {
          const suggested = Math.ceil((prod.buyPrice * 1.25) / 5) * 5;
          itemsToCheck.push({
            productId: prod.id,
            productName: prod.name,
            barcode: prod.barcode || '',
            oldBuyPrice: prod.buyPrice,
            newBuyPrice: prod.buyPrice,
            buyPriceDelta: 0,
            buyPriceDeltaPercent: 0,
            currentSellPrice: prod.sellPrice,
            oldMarginAmount: margin,
            oldMarginPercent: marginPct,
            currentNewMarginAmount: margin,
            currentNewMarginPercent: marginPct,
            suggestedSellPrice: suggested,
            selectedNewSellPrice: suggested,
            alertLevel: marginPct <= 0 ? 'danger' : 'warning',
            alertMessage:
              marginPct <= 0
                ? 'البيع بالخسارة! سعر الشراء يساوي أو يتجاوز سعر البيع.'
                : `هامش ربح متآكل (${marginPct}%) أقل من المعدل التجاري الآمن.`,
            applyUpdate: true,
          });
        }
      }
    });

    if (itemsToCheck.length === 0) {
      notify.success('جميع أسعار البيع في المتجر تحقق هوامش ربح جيدة وآمنة!');
      return;
    }

    setPendingPriceChanges(itemsToCheck);
    setIsPriceModalOpen(true);
  };

  // طباعة أمر الشراء
  const handlePrintPo = (po: PurchaseOrder) => {
    const supplierName =
      suppliers.find((s: Supplier) => String(s.id) === String(po.supplierId))?.name ||
      'مورد افتراضي';
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      notify.error('تعذر فتح نافذة الطباعة. الرجاء السماح بالنوافذ المنبثقة.');
      return;
    }
    printWindow.document.write(`
      <html dir="rtl">
        <head>
          <title>أمر شراء ${escapeHtml(po.id)}</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 30px; text-align: right; }
            h1 { color: #1e293b; font-size: 20px; border-bottom: 2px solid #e2e8f0; padding-bottom: 10px; margin-bottom: 15px; }
            .meta { margin-bottom: 20px; font-size: 13px; color: #475569; }
            .meta div { margin-bottom: 4px; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 13px; }
            th, td { border: 1px solid #cbd5e1; padding: 8px 12px; }
            th { background-color: #f8fafc; font-weight: bold; }
            .text-center { text-align: center; }
            .text-left { text-align: left; }
            .total { margin-top: 20px; font-size: 16px; font-weight: bold; text-align: left; }
          </style>
        </head>
        <body>
          <h1>أمر شراء رقم: ${escapeHtml(po.id)}</h1>
          <div class="meta">
            <div><strong>المورد:</strong> ${escapeHtml(supplierName)}</div>
            <div><strong>التاريخ:</strong> ${escapeHtml(po.date)}</div>
            <div><strong>الحالة:</strong> ${escapeHtml(po.status)}</div>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width: 40px;">#</th>
                <th>اسم المنتج / الصنف</th>
                <th class="text-center" style="width: 80px;">الكمية</th>
                <th class="text-left" style="width: 120px;">سعر الوحدة</th>
                <th class="text-left" style="width: 120px;">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              ${po.items
                .map(
                  (item: PurchaseOrderItem, idx: number) => `
                <tr>
                  <td class="text-center">${idx + 1}</td>
                  <td>${escapeHtml(item.productName)} ${item.barcode ? `<small style="color:#64748b">(${escapeHtml(item.barcode)})</small>` : ''}</td>
                  <td class="text-center">${escapeHtml(String(item.qty))}</td>
                  <td class="text-left font-mono">${escapeHtml(formatDZD(item.unitPrice))}</td>
                  <td class="text-left font-mono font-bold">${escapeHtml(formatDZD(item.total))}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
          <div class="total">
            المبلغ الإجمالي: ${escapeHtml(formatDZD(po.totalAmount))}
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    setTimeout(() => printWindow.close(), 600);
  };

  // اعتماد / رفض استلام الهاتف المعلق (Maker-Checker)
  const handleApproveMobileReceipt = async (
    receipt: PendingMobileReceipt,
    extraOpts?: { allowOverReceipt?: boolean }
  ) => {
    if (typeof MobileAPI.approveReceipt !== 'function') return;
    setReceiptProcessingId(receipt.id);
    try {
      const itemsPayload = receipt.items.map((item, idx) => {
        const overrideKey = `${receipt.id}:${idx}`;
        const rawCost = receiptCostOverrides[overrideKey];
        const parsedCost =
          rawCost !== undefined && rawCost.trim() !== '' ? Number(rawCost) : undefined;
        return {
          productId: item.productId,
          barcode: item.barcode,
          baseUnitsQty: item.qty,
          ...(item.batchNumber ? { batchNumber: item.batchNumber } : {}),
          ...(item.expiryDate ? { expiryDate: item.expiryDate } : {}),
          ...(parsedCost !== undefined && Number.isFinite(parsedCost) && parsedCost >= 0
            ? { unitCost: parsedCost }
            : {}),
        };
      });
      const chosenSupplierId =
        receiptSupplierOverrides[receipt.id] ||
        (receipt.supplier_id != null ? String(receipt.supplier_id) : '');
      const res = await MobileAPI.approveReceipt(receipt.id, {
        location: receipt.location,
        ...(chosenSupplierId ? { supplierId: chosenSupplierId } : {}),
        allowUnlistedItems: Boolean(receiptAllowUnlisted[receipt.id]),
        ...(extraOpts?.allowOverReceipt ? { allowOverReceipt: true } : {}),
        items: itemsPayload,
        idempotencyKey: `MOB-RCV-APR-${receipt.id}-${uuid()}`,
      });
      if (res?.success) {
        setPendingMobileReceipts(prev => prev.filter(r => r.id !== receipt.id));
        if (res.purchaseOrder && typeof res.purchaseOrder === 'object') {
          const updatedServerPo = res.purchaseOrder as PurchaseOrder;
          setPurchaseOrders(
            purchaseOrders.map(po =>
              String(po.id) === String(updatedServerPo.id) ? updatedServerPo : po
            )
          );
        }
        if (res.supplierInvoice && typeof res.supplierInvoice === 'object') {
          const newInv = res.supplierInvoice as SupplierInvoice;
          const exists = supplierInvoices.some(inv => String(inv.id) === String(newInv.id));
          void setSupplierInvoices(
            exists
              ? supplierInvoices.map(inv => (String(inv.id) === String(newInv.id) ? newInv : inv))
              : [newInv, ...supplierInvoices]
          );
        }
        notify.success(`تم اعتماد استلام الهاتف #${receipt.id} وتحديث المخزون بنجاح`);
      }
    } catch (err) {
      const apiErr = err as {
        status?: unknown;
        message?: string;
        payload?: { code?: unknown } | null;
      };
      if (
        !extraOpts?.allowOverReceipt &&
        apiErr?.status === 409 &&
        apiErr?.payload?.code === 'PO_OVER_RECEIPT'
      ) {
        const confirmedOver = await notify.confirm(
          `${apiErr.message || 'الكمية المستلمة تتجاوز الكمية المطلوبة في أمر الشراء.'}\n\nهل تريد السماح بالاستلام الزائد واعتماد الطلب؟`
        );
        if (confirmedOver) {
          await handleApproveMobileReceipt(receipt, { allowOverReceipt: true });
          return;
        }
      }
      notifyError(err, 'تعذر اعتماد طلب استلام الهاتف');
    } finally {
      setReceiptProcessingId(null);
    }
  };

  const handleRejectMobileReceipt = async (receiptId: number) => {
    if (typeof MobileAPI.rejectReceipt !== 'function') return;
    setReceiptProcessingId(receiptId);
    try {
      const res = await MobileAPI.rejectReceipt(receiptId, 'تم الرفض من المراجعة المكتبية');
      if (res?.success) {
        setPendingMobileReceipts(prev => prev.filter(r => r.id !== receiptId));
        notify.info(`تم رفض طلب الاستلام #${receiptId}`);
      }
    } catch (err) {
      notifyError(err, 'تعذر رفض طلب استلام الهاتف');
    } finally {
      setReceiptProcessingId(null);
    }
  };

  // تأكيد استلام أمر الشراء (جزئياً أو كلياً) وتغذية المخزون
  const handleConfirmReceipt = (
    order: PurchaseOrder,
    opts?: { quantitiesByIndex?: Record<number, number>; location?: 'shop' | 'warehouse' }
  ) => {
    if (order.status === 'مستلم') return;

    const targetLocation = resolveOrderTargetLocation(opts?.location, enableWarehousePolicy);
    const defaultRemainingByIdx: Record<number, number> = {};
    order.items.forEach((it, idx) => {
      defaultRemainingByIdx[idx] = Math.max(
        0,
        (Number(it.qty) || 0) - (Number(it.receivedQty) || 0)
      );
    });

    const { updatedOrder, receiptLines } = applyPartialReceiptToOrder(
      order,
      opts?.quantitiesByIndex ?? defaultRemainingByIdx
    );

    if (receiptLines.length === 0) {
      notify.warning('لا توجد كميات صالحة للاستلام');
      return;
    }

    const { productsToUpdate, purchaseProductsPayload } = buildPurchaseProductsPayload(
      receiptLines.map(({ item, receivedNow }) => ({
        productId: item.productId,
        barcode: item.barcode,
        productName: item.productName,
        qty: receivedNow,
        unitPrice: item.unitPrice,
        expiryDate: item.expiryDate,
        batchNo: item.batchNo,
      })),
      products,
      targetLocation,
      () => `B-tmp_${(uuid().split('-')[0] ?? 'TMP').toUpperCase()}`
    );

    if (productsToUpdate.length > 0) {
      updateProductsDelta(productsToUpdate);
    }

    // الربط المحاسبي الكامل: توليد فاتورة مورد رسمية وإدراجها في دفتر الأستاذ وديون الموردين (المرحلة 1)
    const invoiceId = `INV-PO-${order.id}`;

    if (purchaseProductsPayload.length > 0) {
      const recvIdemKey = `RECV-${order.id}-${uuid()}`;
      void enqueue({
        endpoint: '/api/purchase',
        method: 'POST',
        payload: {
          supplierId: order.supplierId,
          supplierInvoiceId: invoiceId,
          location: targetLocation,
          products: purchaseProductsPayload,
          idempotencyKey: recvIdemKey,
        },
        idempotencyKey: recvIdemKey,
      });
    }

    const alreadyHasInvoice = supplierInvoices.some(
      inv => String(inv.poId) === String(order.id) || String(inv.id) === invoiceId
    );

    if (!alreadyHasInvoice) {
      const invoiceNumber = `FAC-${order.id}`;
      const newInvoice: SupplierInvoice = {
        id: invoiceId,
        invoiceNumber,
        supplierId: order.supplierId,
        poId: String(order.id),
        date: order.date || new Date().toISOString(),
        dueDate:
          order.expectedDate ||
          calculateInvoiceDueDate(
            order.date || new Date().toISOString(),
            suppliers.find(s => String(s.id) === String(order.supplierId))?.paymentTerms
          ),
        totalAmount: order.totalAmount,
        paidAmount: 0,
        status: 'غير مدفوعة',
        items: order.items,
        isOCR: false,
      };

      void setSupplierInvoices([newInvoice, ...supplierInvoices]);

      void enqueue({
        endpoint: '/api/supplier-invoices',
        method: 'POST',
        payload: newInvoice,
        idempotencyKey: `SUP-INV-PO-${order.id}`,
      });
    }

    const supplierName = suppliers.find(s => String(s.id) === String(order.supplierId))?.name || '';
    void enqueue({
      endpoint: `/api/purchase-orders/${encodeURIComponent(String(order.id))}`,
      method: 'PUT',
      payload: serializePurchaseOrderForServer(updatedOrder, supplierName),
      idempotencyKey: `PO-UPD-${order.id}-${uuid()}`,
    });

    setPurchaseOrders(
      purchaseOrders.map(po => (String(po.id) === String(order.id) ? updatedOrder : po))
    );
    setSelectedPoForDetail(updatedOrder);
    notify.success(
      updatedOrder.status === 'استلام جزئي'
        ? 'تم تسجيل الاستلام الجزئي وتحديث المخزون وقيد الفاتورة بنجاح'
        : 'تم تأكيد استلام أمر الشراء وتغذية المخزون وقيد الفاتورة في حساب المورد بنجاح'
    );

    const priceChanges = detectBuyPriceChanges(
      receiptLines.map(line => line.item),
      products
    );
    if (priceChanges.length > 0) {
      setPendingPriceChanges(priceChanges);
      setIsPriceModalOpen(true);
    }
  };

  const handleBarcodeChange = (val: string) => {
    const resolved = parseBarcodeOrScale(val, products);
    if (resolved) {
      const found = resolved.product;
      setNewItemForm(prev => ({
        ...prev,
        barcode: found.barcode || val,
        productName: found.name,
        unitPrice: found.buyPrice.toString(),
        qty: resolved.qty > 1 ? String(resolved.qty) : prev.qty || '1',
        expiryDate: resolved.expiryDate || prev.expiryDate,
      }));
    } else {
      setNewItemForm(prev => ({ ...prev, barcode: val }));
    }
  };

  useBarcodeScanner(scannedCode => {
    const clean = scannedCode.trim();
    if (!clean) return;
    const resolved = parseBarcodeOrScale(clean, products);
    if (resolved) {
      const found = resolved.product;
      setNewItemForm(prev => ({
        ...prev,
        barcode: found.barcode || clean,
        productName: found.name,
        unitPrice: found.buyPrice.toString(),
        qty: resolved.qty > 1 ? String(resolved.qty) : prev.qty || '1',
        expiryDate: resolved.expiryDate || prev.expiryDate,
      }));
      posSounds.playAdd();
    } else {
      setNewItemForm(prev => ({ ...prev, barcode: clean }));
      posSounds.playError();
    }
  }, isNewModalOpen && !isOcrModalOpen);

  const handleAddItem = () => {
    if (!newItemForm.productName?.trim()) {
      notify.warning('الرجاء إدخال اسم المنتج أو الصنف');
      return;
    }
    const numQty = Number(newItemForm.qty);
    if (!Number.isFinite(numQty) || numQty <= 0) {
      notify.warning('يجب أن تكون الكمية أكبر من الصفر');
      return;
    }
    const numPrice = Number(newItemForm.unitPrice);
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      notify.warning('سعر الوحدة يجب أن يكون صفراً أو موجباً');
      return;
    }

    setNewPoItems([
      ...newPoItems,
      {
        barcode: newItemForm.barcode,
        productName: newItemForm.productName.trim(),
        qty: numQty,
        unitPrice: numPrice,
        expiryDate: newItemForm.expiryDate || undefined,
      },
    ]);
    setNewItemForm({ barcode: '', productName: '', qty: '', unitPrice: '', expiryDate: '' });
  };

  const handleSubmitPO = () => {
    if (!newPoSupplier || newPoSupplier === '') {
      notify.warning('يجب اختيار المورد قبل إنشاء أمر الشراء');
      return;
    }
    const selectedSupplier = suppliers.find(
      (s: Supplier) => String(s.id) === String(newPoSupplier)
    );
    if (!selectedSupplier) {
      notify.warning('المورد المختار غير موجود في قاعدة البيانات');
      return;
    }
    if (newPoItems.length === 0) {
      notify.warning('يجب إضافة منتج واحد على الأقل');
      return;
    }
    const totalAmount = sumMoney(
      newPoItems.map((item: NewPoItem) => lineTotal(item.unitPrice, item.qty))
    );
    const newPoId = `PO-tmp_${uuid()}`;

    const newPO: PurchaseOrder = {
      id: newPoId,
      supplierId: selectedSupplier.id,
      date: new Date().toISOString().split('T')[0] ?? new Date().toISOString(),
      status: (syncWithInventory ? 'مستلم' : 'قيد الموافقة') as 'مستلم' | 'قيد الموافقة',
      totalAmount,
      items: newPoItems.map((item: NewPoItem): PurchaseOrderItem => ({
        id: `tmp_${uuid()}`,
        barcode: item.barcode,
        productName: item.productName,
        qty: item.qty,
        unit: 'حبة',
        unitPrice: item.unitPrice,
        total: lineTotal(item.unitPrice, item.qty),
        receivedQty: syncWithInventory ? item.qty : 0,
        expiryDate: item.expiryDate,
      })),
    };

    void enqueue({
      endpoint: '/api/purchase-orders',
      method: 'POST',
      payload: serializePurchaseOrderForServer(newPO, selectedSupplier.name),
      idempotencyKey: `PO-CREATE-${newPoId}`,
    });

    if (syncWithInventory) {
      const targetLocation = resolveOrderTargetLocation(
        enableWarehousePolicy ? newPoLocation : undefined,
        enableWarehousePolicy
      );
      const { productsToUpdate, purchaseProductsPayload } = buildPurchaseProductsPayload(
        newPoItems,
        products,
        targetLocation,
        () => `B-tmp_${(uuid().split('-')[0] ?? 'TMP').toUpperCase()}`
      );

      if (productsToUpdate.length > 0) {
        updateProductsDelta(productsToUpdate);
      }

      // إنشاء فاتورة مورد مستلمة تلقائياً في دفتر الأستاذ عند الاستلام المباشر (المرحلة 4)
      const invoiceId = `INV-PO-${newPoId}`;

      if (purchaseProductsPayload.length > 0) {
        void enqueue({
          endpoint: '/api/purchase',
          method: 'POST',
          payload: {
            supplierId: selectedSupplier.id,
            supplierInvoiceId: invoiceId,
            location: targetLocation,
            products: purchaseProductsPayload,
            idempotencyKey: newPoId,
          },
          idempotencyKey: newPoId,
        });
      }

      const newInvoice: SupplierInvoice = {
        id: invoiceId,
        invoiceNumber: `FAC-${newPoId}`,
        supplierId: selectedSupplier.id,
        poId: String(newPoId),
        date: newPO.date,
        dueDate: calculateInvoiceDueDate(newPO.date, selectedSupplier.paymentTerms),
        totalAmount: newPO.totalAmount,
        paidAmount: 0,
        status: 'غير مدفوعة',
        items: newPO.items,
        isOCR: false,
      };

      void setSupplierInvoices([newInvoice, ...supplierInvoices]);

      void enqueue({
        endpoint: '/api/supplier-invoices',
        method: 'POST',
        payload: newInvoice,
        idempotencyKey: `SUP-INV-PO-${newPoId}`,
      });
    }

    setPurchaseOrders([newPO, ...purchaseOrders]);
    setIsNewModalOpen(false);
    setNewPoItems([]);
    setSyncWithInventory(true);
    notify.success('تم إنشاء أمر الشراء بنجاح' + (syncWithInventory ? ' وتم تحديث المخزون' : ''));

    // كشف تغيرات أسعار الشراء عند التزامن المباشر مع المخزون (P6)
    if (syncWithInventory) {
      const priceChanges = detectBuyPriceChanges(newPO.items, products);
      if (priceChanges.length > 0) {
        setPendingPriceChanges(priceChanges);
        setIsPriceModalOpen(true);
      }
    }
  };

  const normalizedSearch = search.trim().toLowerCase();
  const pos = purchaseOrders.filter((po: PurchaseOrder) => {
    if (!normalizedSearch) return true;
    const supplierName =
      suppliers.find((s: Supplier) => String(s.id) === String(po.supplierId))?.name || '';
    const matchesItem = po.items.some(item =>
      item.productName.toLowerCase().includes(normalizedSearch)
    );
    return (
      String(po.id).toLowerCase().includes(normalizedSearch) ||
      supplierName.toLowerCase().includes(normalizedSearch) ||
      matchesItem
    );
  });

  return (
    <div className="space-y-6 animate-fadeIn" dir="rtl">
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-3xl overflow-hidden shadow-sm">
        <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex flex-col sm:flex-row sm:justify-between items-start sm:items-center gap-4 bg-slate-50/50 dark:bg-slate-900/40">
          <h3 className="font-black text-slate-800 dark:text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            أوامر الشراء (Purchase Orders)
          </h3>
          <div className="flex gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="بحث برقم الأمر أو المورد..."
                value={search}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                className="w-full pl-4 pr-10 py-2 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl text-sm text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleOpenPriceWatch}
              className="bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 rounded-xl text-sm font-bold shadow-md shadow-amber-200 dark:shadow-none transition-all flex items-center gap-2 shrink-0 active:scale-98"
              title="فحص تغير أسعار الشراء وهوامش الربح للأصناف في المخزن"
            >
              <TrendingUp className="w-4 h-4" />
              مراقبة وهوامش الأسعار
            </button>
            <button
              type="button"
              onClick={() => setIsOcrModalOpen(true)}
              className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white px-4 py-2 rounded-xl text-sm font-bold shadow-md shadow-emerald-200 dark:shadow-none transition-all flex items-center gap-2 shrink-0 active:scale-98"
            >
              <Camera className="w-4 h-4" />
              مسح وصل الشراء (OCR)
            </button>
            <button
              type="button"
              onClick={() => {
                if (!newPoSupplier && suppliers[0]?.id !== undefined) {
                  setNewPoSupplier(suppliers[0].id);
                }
                setIsNewModalOpen(true);
              }}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-sm font-bold shadow-md shadow-indigo-200 dark:shadow-none transition-colors flex items-center gap-2 shrink-0"
            >
              <Plus className="w-4 h-4" />
              أمر شراء جديد
            </button>
          </div>
        </div>

        {pendingMobileReceipts.length > 0 && (
          <div className="mx-4 mt-3 mb-1 p-4 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-black text-emerald-900 dark:text-emerald-200">
                استلامات الهاتف المعلقة ({pendingMobileReceipts.length})
              </span>
              <span className="text-[11px] text-emerald-700 dark:text-emerald-300 font-bold">
                مراجعة وتأكيد التكلفة قبل القيد المحاسبي والمخزني
              </span>
            </div>
            <div className="space-y-2.5">
              {pendingMobileReceipts.map(receipt => {
                const hasUnlisted = receipt.items.some(it => it.isUnlisted);
                const busy = receiptProcessingId === receipt.id;
                return (
                  <div
                    key={receipt.id}
                    className="p-3 bg-white dark:bg-slate-800 border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        #{receipt.id} • {receipt.device_name || receipt.device_id} •{' '}
                        {receipt.po_order_number
                          ? `أمر شراء: ${receipt.po_order_number}`
                          : 'استلام حر'}
                        <span className="mr-2 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[10px]">
                          {receipt.location === 'warehouse' ? 'المستودع' : 'المتجر'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!receipt.po_id && !receipt.supplier_id && (
                          <select
                            aria-label="اختيار المورد للاستلام الحر"
                            value={receiptSupplierOverrides[receipt.id] ?? ''}
                            onChange={e =>
                              setReceiptSupplierOverrides(prev => ({
                                ...prev,
                                [receipt.id]: e.target.value,
                              }))
                            }
                            className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100"
                          >
                            <option value="">-- اختر المورد --</option>
                            {suppliers.map(s => (
                              <option key={s.id} value={String(s.id)}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        )}
                        {hasUnlisted && (
                          <label className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300 font-bold">
                            <input
                              type="checkbox"
                              checked={Boolean(receiptAllowUnlisted[receipt.id])}
                              onChange={e =>
                                setReceiptAllowUnlisted(prev => ({
                                  ...prev,
                                  [receipt.id]: e.target.checked,
                                }))
                              }
                            />
                            السماح بأصناف غير مدرجة
                          </label>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApproveMobileReceipt(receipt)}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold disabled:opacity-50"
                        >
                          اعتماد الاستلام
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRejectMobileReceipt(receipt.id)}
                          className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-bold disabled:opacity-50"
                        >
                          رفض
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-700">
                      {receipt.items.map((item, idx) => {
                        const overrideKey = `${receipt.id}:${idx}`;
                        return (
                          <div
                            key={overrideKey}
                            className="py-1.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {item.productName ||
                                  item.barcode ||
                                  `#${item.productId ?? idx + 1}`}
                              </span>
                              <span className="mr-2 font-mono text-indigo-600 dark:text-indigo-400">
                                ×{item.qty}
                              </span>
                              {item.orderedQty !== null && (
                                <span className="mr-2 text-[10px] text-slate-500">
                                  (مطلوب: {item.orderedQty} • مستلم مسبقاً:{' '}
                                  {item.alreadyReceivedQty ?? 0})
                                </span>
                              )}
                              {item.isUnlisted && (
                                <span className="mr-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                                  خارج أمر الشراء
                                </span>
                              )}
                              {item.missingCostWarning && (
                                <span className="mr-2 px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">
                                  تكلفة غير محددة
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="سعر التكلفة (دج)"
                                value={
                                  receiptCostOverrides[overrideKey] ??
                                  (item.derivedUnitCost > 0 ? String(item.derivedUnitCost) : '')
                                }
                                onChange={e =>
                                  setReceiptCostOverrides(prev => ({
                                    ...prev,
                                    [overrideKey]: e.target.value,
                                  }))
                                }
                                className="w-32 px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 font-mono text-xs"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {pendingOcrDrafts.length > 0 && (
          <div className="mx-4 mt-3 mb-1 p-3 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-indigo-900 dark:text-indigo-200">
              توجد {pendingOcrDrafts.length} مسودة فاتورة OCR مرسلة من الهاتف بانتظار المراجعة
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {(showAllOcrDrafts ? pendingOcrDrafts : pendingOcrDrafts.slice(0, 3)).map(d => (
                <div key={d.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (d.payload && Array.isArray(d.payload.products)) {
                        setPhoneOcrDraft({
                          ...(d.payload as unknown as ScanResponseData),
                          draftId: d.id,
                          attachments: Array.isArray(d.attachments) ? d.attachments : [],
                        });
                        setActiveOcrDraftId(d.id);
                        setIsOcrModalOpen(true);
                      }
                    }}
                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold transition-colors"
                  >
                    فتح #{d.id} ({d.supplier_name || `${d.product_count} صنف`})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof MobileAPI.updateOcrDraftStatus === 'function') {
                        void MobileAPI.updateOcrDraftStatus(d.id, 'dismissed').finally(() => {
                          void refreshPendingOcrDrafts();
                          window.dispatchEvent(new CustomEvent('mobile-ocr-drafts-updated'));
                        });
                      }
                    }}
                    title="تجاهل المسودة"
                    className="px-2 py-1 bg-white dark:bg-slate-800 text-slate-500 hover:text-rose-600 border border-slate-200 dark:border-slate-700 rounded-lg font-bold"
                  >
                    ×
                  </button>
                </div>
              ))}
              {pendingOcrDrafts.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllOcrDrafts(prev => !prev)}
                  className="px-2.5 py-1 bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700 rounded-lg font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors"
                >
                  {showAllOcrDrafts ? 'عرض أقل' : `عرض الكل (${pendingOcrDrafts.length})`}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 text-xs">
                <th className="p-4 font-bold">رقم الأمر</th>
                <th className="p-4 font-bold">التاريخ</th>
                <th className="p-4 font-bold">المورد</th>
                <th className="p-4 font-bold text-center">المبلغ الإجمالي</th>
                <th className="p-4 font-bold text-center">الحالة</th>
                <th className="p-4 font-bold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-slate-700 dark:text-slate-300 font-medium">
              {pos.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="p-8 text-center text-slate-400 dark:text-slate-500 font-bold"
                  >
                    لا توجد أوامر شراء مطابقة
                  </td>
                </tr>
              ) : (
                pos.map((po: PurchaseOrder) => {
                  const supplierName =
                    suppliers.find((s: Supplier) => String(s.id) === String(po.supplierId))?.name ||
                    'مورد افتراضي';
                  return (
                    <tr
                      key={po.id}
                      className="hover:bg-slate-50/50 dark:hover:bg-slate-700/40 transition-colors"
                    >
                      <td className="p-4 font-mono font-bold text-xs text-slate-800 dark:text-slate-200">
                        {po.id}
                      </td>
                      <td className="p-4 text-xs text-slate-600 dark:text-slate-400" dir="ltr">
                        {po.date}
                      </td>
                      <td className="p-4 font-bold text-slate-800 dark:text-white">
                        {supplierName}
                      </td>
                      <td className="p-4 text-center font-mono font-black text-slate-800 dark:text-slate-100">
                        {formatDZD(po.totalAmount)}
                      </td>
                      <td className="p-4 text-center">
                        <span
                          className={`px-2 py-1 rounded text-[10px] font-bold border flex items-center justify-center gap-1 w-fit mx-auto ${
                            po.status === 'مستلم'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                              : po.status === 'استلام جزئي'
                                ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800'
                                : po.status === 'قيد الموافقة'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800'
                                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {po.status === 'مستلم' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {po.status}
                        </span>
                        {po.status === 'مستلم' && (
                          <span className="block mt-1 text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/80 dark:border-indigo-800 px-1.5 py-0.5 rounded w-fit mx-auto">
                            فاتورة: FAC-{po.id}
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center flex justify-center gap-2">
                        <button
                          onClick={() => handlePrintPo(po)}
                          className="text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 p-1.5 rounded-lg border border-slate-200 dark:border-slate-600 transition-colors"
                          title="طباعة أمر الشراء"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setSelectedPoForDetail(po)}
                          className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 p-1.5 rounded-lg border border-indigo-100 dark:border-indigo-800 transition-colors"
                          title="التفاصيل"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* نافذة أمر شراء جديد */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        maxWidth="max-w-2xl"
        title={
          <div className="flex items-center gap-3 text-slate-800 dark:text-white">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
              <Package size={22} />
            </div>
            <span className="font-bold text-base sm:text-lg">إنشاء أمر شراء جديد</span>
          </div>
        }
      >
        <div className="flex flex-col flex-1 min-h-0">
          <div className="p-6 flex-1 overflow-y-auto space-y-6 custom-scrollbar max-h-[60vh]">
            <div>
              <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                اختر المورد
              </label>
              <select
                value={String(newPoSupplier)}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setNewPoSupplier(e.target.value)
                }
                className="w-full bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-4 py-3 focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800 dark:text-slate-100"
              >
                {suppliers.length === 0 && <option value="">لا يوجد موردون مسجلون</option>}
                {suppliers.map((s: Supplier) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name} - {s.company}
                  </option>
                ))}
              </select>
            </div>

            <div className="border border-slate-200 dark:border-slate-700 rounded-2xl p-4 bg-slate-50 dark:bg-slate-800/80 space-y-4">
              <h4 className="text-sm font-black text-slate-800 dark:text-white">
                إضافة منتجات (دعم الباركود وتاريخ الصلاحية)
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                <input
                  type="text"
                  placeholder="الباركود (اختياري)"
                  value={newItemForm.barcode}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    handleBarcodeChange(e.target.value)
                  }
                  className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 font-mono text-slate-800 dark:text-slate-100"
                  autoFocus
                />
                <div className="relative col-span-2">
                  <input
                    type="text"
                    placeholder="اسم المنتج (ابحث أو اكتب)"
                    list="productsList"
                    value={newItemForm.productName}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const val = e.target.value;
                      const found = products.find((p: Product) => p.name === val);
                      setNewItemForm({
                        ...newItemForm,
                        productName: val,
                        barcode: found ? found.barcode : newItemForm.barcode,
                        unitPrice: found ? found.buyPrice.toString() : newItemForm.unitPrice,
                      });
                    }}
                    className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100"
                  />
                  <datalist id="productsList">
                    {products.map((p: Product) => (
                      <option key={p.id} value={p.name} />
                    ))}
                  </datalist>
                </div>
                <input
                  type="number"
                  min="1"
                  placeholder="الكمية"
                  value={newItemForm.qty}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setNewItemForm({ ...newItemForm, qty: e.target.value })
                  }
                  className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 font-bold text-slate-800 dark:text-slate-100"
                />
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="سعر الوحدة"
                  value={newItemForm.unitPrice}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setNewItemForm({ ...newItemForm, unitPrice: e.target.value })
                  }
                  className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    تاريخ الصلاحية (اختياري):
                  </label>
                  <input
                    type="date"
                    value={newItemForm.expiryDate}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setNewItemForm({ ...newItemForm, expiryDate: e.target.value })
                    }
                    className="flex-1 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
              <button
                onClick={handleAddItem}
                className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Plus className="w-4 h-4" />
                إضافة للقائمة
              </button>
            </div>

            {newPoItems.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
                <table className="w-full text-right text-sm">
                  <thead className="bg-slate-100 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 text-xs">
                    <tr>
                      <th className="p-3 font-bold">المنتج</th>
                      <th className="p-3 font-bold">الكمية</th>
                      <th className="p-3 font-bold">السعر</th>
                      <th className="p-3 font-bold">المجموع</th>
                      <th className="p-3 font-bold"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                    {newPoItems.map((item: NewPoItem, idx: number) => (
                      <tr key={idx} className="bg-white dark:bg-slate-800">
                        <td className="p-3 font-bold text-slate-800 dark:text-slate-200">
                          {item.productName}
                          {item.barcode && (
                            <span className="block text-[10px] text-slate-400 font-mono font-normal">
                              [{item.barcode}]
                            </span>
                          )}
                          {item.expiryDate && (
                            <span className="block text-[10px] text-rose-500 dark:text-rose-400 font-bold">
                              صلاحية: {item.expiryDate}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-slate-700 dark:text-slate-300">{item.qty}</td>
                        <td className="p-3 text-slate-700 dark:text-slate-300">
                          {formatDZD(item.unitPrice)}
                        </td>
                        <td className="p-3 font-bold text-indigo-600 dark:text-indigo-400">
                          {formatDZD(lineTotal(item.unitPrice, item.qty))}
                        </td>
                        <td className="p-3 text-left">
                          <button
                            onClick={() =>
                              setNewPoItems(
                                newPoItems.filter((_: NewPoItem, i: number) => i !== idx)
                              )
                            }
                            className="text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 p-1.5 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="bg-indigo-50 dark:bg-indigo-950/40 p-4 border-t border-indigo-100 dark:border-indigo-900 flex justify-between items-center">
                  <span className="font-bold text-indigo-900 dark:text-indigo-300">
                    المجموع الكلي:
                  </span>
                  <span className="font-black text-xl text-indigo-700 dark:text-indigo-400">
                    {formatDZD(
                      sumMoney(
                        newPoItems.map((item: NewPoItem) => lineTotal(item.unitPrice, item.qty))
                      )
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="p-6 border-t border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 space-y-4">
            <label className="flex items-center gap-3 cursor-pointer p-3 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 rounded-xl border border-emerald-200 dark:border-emerald-800 w-full">
              <input
                type="checkbox"
                checked={syncWithInventory}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setSyncWithInventory(e.target.checked)
                }
                className="w-5 h-5 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
              />
              <div className="flex flex-col">
                <span className="font-bold text-sm">
                  استلام البضاعة فوراً وتحديث المخزون (Sync Inventory)
                </span>
                <span className="text-xs text-emerald-600/80 dark:text-emerald-400/80">
                  {enableWarehousePolicy
                    ? 'سيتم إضافة الكميات مباشرة إلى الموقع المحدد'
                    : 'سيتم إضافة الكميات مباشرة إلى رصيد المتجر'}
                </span>
              </div>
            </label>

            {syncWithInventory && enableWarehousePolicy && (
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  وجهة الاستلام:
                </label>
                <select
                  value={newPoLocation}
                  onChange={e =>
                    setNewPoLocation(e.target.value === 'warehouse' ? 'warehouse' : 'shop')
                  }
                  className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  <option value="warehouse">المستودع (Warehouse)</option>
                  <option value="shop">المحل (Shop)</option>
                </select>
              </div>
            )}

            <button
              onClick={handleSubmitPO}
              className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-md transition-colors"
            >
              حفظ واعتماد الأمر
            </button>
          </div>
        </div>
      </Modal>

      {/* نافذة تفاصيل أمر الشراء */}
      <PurchaseOrderDetailModal
        isOpen={!!selectedPoForDetail}
        onClose={() => setSelectedPoForDetail(null)}
        order={selectedPoForDetail}
        supplierName={
          suppliers.find((s: Supplier) => String(s.id) === String(selectedPoForDetail?.supplierId))
            ?.name || 'مورد افتراضي'
        }
        invoice={
          selectedPoForDetail
            ? supplierInvoices.find(
                inv =>
                  String(inv.poId) === String(selectedPoForDetail.id) ||
                  String(inv.id) === `INV-PO-${selectedPoForDetail.id}`
              ) || null
            : null
        }
        enableWarehouse={enableWarehousePolicy}
        onConfirmReceipt={handleConfirmReceipt}
        onPrint={handlePrintPo}
      />

      {/* نافذة مسح وصولات وفواتير الشراء بالذكاء الاصطناعي (OCR) */}
      <InvoiceOCRModal
        isOpen={isOcrModalOpen}
        onClose={() => {
          setIsOcrModalOpen(false);
          setPhoneOcrDraft(null);
          setActiveOcrDraftId(null);
        }}
        suppliers={suppliers}
        products={products}
        initialPhoneDraft={phoneOcrDraft}
        onDraftConsumed={promotion => {
          if (activeOcrDraftId && typeof MobileAPI.updateOcrDraftStatus === 'function') {
            void MobileAPI.updateOcrDraftStatus(activeOcrDraftId, 'imported', promotion).finally(
              () => {
                void refreshPendingOcrDrafts();
                window.dispatchEvent(new CustomEvent('mobile-ocr-drafts-updated'));
              }
            );
          }
          setPhoneOcrDraft(null);
          setActiveOcrDraftId(null);
        }}
        onOrderCreated={createdPo => {
          setSelectedPoForDetail(createdPo);
        }}
      />

      {/* نافذة مواكبة تغير الأسعار وحماية هامش الربح (P6) */}
      <PriceChangeAdjustmentModal
        isOpen={isPriceModalOpen}
        onClose={() => setIsPriceModalOpen(false)}
        items={pendingPriceChanges}
        onApply={handleApplyPriceChanges}
      />

      {/* نافذة طباعة ملصقات الباركود والرفوف للأسعار المعدلة */}
      <BarcodeLabelsModal
        isOpen={isBarcodeLabelsModalOpen}
        onClose={() => {
          setIsBarcodeLabelsModalOpen(false);
          setLabelsProductsToPrint([]);
        }}
        initialSelectedProducts={labelsProductsToPrint}
      />
    </div>
  );
}
