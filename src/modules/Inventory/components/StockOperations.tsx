import { logger } from '../../../shared/utils/logger';
import React, { useState, useEffect, useCallback } from 'react';
import { notify, notifyError } from '../../../shared/notify';
import { normalizeArabic } from '../../../shared/utils/normalizeArabic';
import {
  Search,
  Save,
  History,
  Check,
  FileText,
  BarChart2,
  Trash2,
  AlertCircle,
  RefreshCw,
  Camera,
  ArrowLeftRight,
} from 'lucide-react';
import { formatDZD } from '../../../shared/utils/format';
import { computeBulkReconciliationSummary } from '../sessions/logic/calcAdjustment';
import { getProductThreshold } from '../sessions/logic/lowStock';
import {
  buildStockTransferPayload,
  validateStockTransferRequest,
  type StockLocation,
} from '../utils/warehouseTransferHelpers';
import { useInventory } from '../hooks/useInventory';
import { useStore, type AppState } from '../../../store/useStore';
import { InventoryAPI, AppError, apiFetch } from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { BarcodeScannerModal } from '../../../shared/components/BarcodeScannerModal';
import {
  parseBarcodeOrScale,
  type ParsedScaleBarcodeResult,
} from '../../../shared/utils/scaleBarcode';
import { posSounds } from '../../../shared/utils/audioUtils';
import type { ErpDocument, Product } from '../../../shared/types';
import { Modal } from '../../../shared/components/Modal';
import { StockTransferTab } from './stockOps/StockTransferTab';
import { StockLedgerTab, type StockLedgerRow } from './stockOps/StockLedgerTab';
import { StockValuationTab, type StockValuationData } from './stockOps/StockValuationTab';

import { uuid } from '../../../lib/uuid';

type BulkItem = {
  product: Product;
  productId: string | number;
  shopStock: number;
  warehouseStock: number;
  buyPrice: number;
};

type InventoryAdjustmentResponse = {
  ok?: boolean;
  success?: boolean;
  product?: Product;
  products?: Product[];
  error?: string;
};

type AdjustmentHistoryRow = {
  id: number | string;
  productId: number | string;
  oldShop: number;
  oldWarehouse: number;
  newShop: number;
  newWarehouse: number;
  shopDiff?: number;
  warehouseDiff?: number;
  diffShop?: number;
  diffWarehouse?: number;
  valueDiff: number;
  reason?: string;
  created_at: string;
};

type LedgerRow = StockLedgerRow;

type ValuationData = StockValuationData;

type ParsedScrapDetails = {
  productName?: string;
  reason?: string;
  diff?: number;
};

const parseScrapDetails = (details: ErpDocument['details']): ParsedScrapDetails => {
  if (typeof details === 'string') {
    try {
      const parsed = JSON.parse(details) as ParsedScrapDetails;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  return details && typeof details === 'object' ? (details as ParsedScrapDetails) : {};
};

export function StockOperations({
  initialProductId = null,
}: {
  initialProductId?: string | number | null;
} = {}) {
  const { products } = useInventory();
  const documents = useStore((state: AppState) => state.documents) as ErpDocument[];
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);
  const updateProductsDelta = useStore((state: AppState) => state.updateProductsDelta);

  const [activeTab, setActiveTab] = useState<
    'single' | 'bulk' | 'transfer' | 'ledger' | 'valuation'
  >('single');
  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string | number | null>(null);
  const [singleIdempotencyKey, setSingleIdempotencyKey] = useState<string>(() => uuid());
  const scannerBurstRef = React.useRef<{ lastTs: number; rapidCount: number }>({
    lastTs: 0,
    rapidCount: 0,
  });

  const guardNumericInputAgainstScannerBurst = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const now = performance.now();
    if (/^\d$/.test(e.key)) {
      const delta = now - scannerBurstRef.current.lastTs;
      if (delta > 0 && delta < 55) {
        scannerBurstRef.current.rapidCount += 1;
      } else {
        scannerBurstRef.current.rapidCount = 1;
      }
      scannerBurstRef.current.lastTs = now;
      if (scannerBurstRef.current.rapidCount >= 6) {
        e.preventDefault();
      }
    } else if (e.key === 'Enter' && scannerBurstRef.current.rapidCount >= 5) {
      e.preventDefault();
      scannerBurstRef.current.rapidCount = 0;
    } else {
      scannerBurstRef.current.rapidCount = 0;
    }
  };

  // Internal Stock Transfer State (Shop <-> Warehouse)
  const [transferSearch, setTransferSearch] = useState('');
  const [transferProductId, setTransferProductId] = useState<string | number | null>(null);
  const [transferFromLoc, setTransferFromLoc] = useState<StockLocation>('warehouse');
  const [transferQty, setTransferQty] = useState('');
  const [transferBatchNo, setTransferBatchNo] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferIdemKey, setTransferIdemKey] = useState<string>(() => uuid());
  const [isTransferSubmitting, setIsTransferSubmitting] = useState(false);

  const [auditForm, setAuditForm] = useState({
    actualShopStock: 0,
    actualWarehouseStock: 0,
    reason: 'عجز جرد',
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);
  const [adjustmentsHistory, setAdjustmentsHistory] = useState<AdjustmentHistoryRow[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);

  // Bulk Reconciliation State
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkItems, setBulkItems] = useState<BulkItem[]>([]);
  const [bulkIdempotencyKey, setBulkIdempotencyKey] = useState<string>(() => uuid());
  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkSuccess, setBulkSuccess] = useState(false);
  const [showBulkConfirmModal, setShowBulkConfirmModal] = useState(false);

  // Ledger Log State
  const [ledgerEntries, setLedgerEntries] = useState<LedgerRow[]>([]);
  const [ledgerFilter, setLedgerFilter] = useState('');
  const [isLedgerLoading, setIsLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  // Valuation State
  const [valuationData, setValuationData] = useState<ValuationData | null>(null);
  const [isValuationLoading, setIsValuationLoading] = useState(false);
  const [valuationError, setValuationError] = useState<string | null>(null);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);

  const normSearch = normalizeArabic(search);
  const filteredProducts = products
    .filter((p: Product) => {
      if (!normSearch) return true;
      return (
        normalizeArabic(p.name).includes(normSearch) ||
        normalizeArabic(p.barcode).includes(normSearch)
      );
    })
    .slice(0, 10);

  const normBulkSearch = normalizeArabic(bulkSearch);
  const filteredBulkProducts = products
    .filter(
      (p: Product) =>
        (!normBulkSearch ||
          normalizeArabic(p.name).includes(normBulkSearch) ||
          normalizeArabic(p.barcode).includes(normBulkSearch)) &&
        !bulkItems.some((item: BulkItem) => item.productId === p.id)
    )
    .slice(0, 10);

  const selectedProductRecord = products.find((prod: Product) => prod.id === selectedProduct);
  const normTransferSearch = normalizeArabic(transferSearch);
  const filteredTransferProducts = products
    .filter((p: Product) => {
      if (!normTransferSearch) return true;
      return (
        normalizeArabic(p.name).includes(normTransferSearch) ||
        normalizeArabic(p.barcode).includes(normTransferSearch)
      );
    })
    .slice(0, 10);
  const selectedTransferProduct = products.find(
    (prod: Product) => String(prod.id) === String(transferProductId)
  );
  const estimatedAdjustmentValue = selectedProductRecord
    ? (auditForm.actualShopStock -
        selectedProductRecord.shopStock +
        (auditForm.actualWarehouseStock - selectedProductRecord.warehouseStock)) *
      selectedProductRecord.buyPrice
    : 0;

  const fetchAdjustmentsHistory = useCallback(async () => {
    setIsHistoryLoading(true);
    try {
      const data = await apiFetch<{ adjustments?: AdjustmentHistoryRow[] }>(
        '/api/inventory/adjustments'
      );
      if (data && Array.isArray(data.adjustments)) {
        setAdjustmentsHistory(data.adjustments);
      }
    } catch (err) {
      logger.error('Error loading adjustment history:', err);
    } finally {
      setIsHistoryLoading(false);
    }
  }, []);

  const selectProductRecord = useCallback((p: Product) => {
    setSelectedProduct(p.id);
    setSingleIdempotencyKey(uuid());
    setAuditForm({
      actualShopStock: p.shopStock,
      actualWarehouseStock: p.warehouseStock,
      reason: 'عجز جرد',
    });
    setSearch(p.name);
  }, []);

  useEffect(() => {
    if (initialProductId == null) return;
    const match = products.find((p: Product) => String(p.id) === String(initialProductId));
    if (match) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      selectProductRecord(match);
    }
  }, [initialProductId, products, selectProductRecord]);

  const handleSelect = (id: string | number) => {
    const p = products.find((prod: Product) => prod.id === id);
    if (p) {
      selectProductRecord(p);
    }
  };

  const handleAuditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;

    const p = products.find((prod: Product) => prod.id === selectedProduct);
    if (!p) return;

    setIsSubmitting(true);

    const payload = {
      productId: p.id,
      countedShop: auditForm.actualShopStock,
      countedWarehouse: auditForm.actualWarehouseStock,
      baseShop: p.shopStock,
      baseWarehouse: p.warehouseStock,
      reason: auditForm.reason,
      idempotencyKey: singleIdempotencyKey,
    };

    const nextTotal = auditForm.actualShopStock + auditForm.actualWarehouseStock;
    const threshold = getProductThreshold(p);
    const optimisticProduct: Product = {
      ...p,
      shopStock: auditForm.actualShopStock,
      warehouseStock: auditForm.actualWarehouseStock,
      status: nextTotal <= 0 ? 'out' : threshold > 0 && nextTotal <= threshold ? 'low' : 'good',
    };

    try {
      const result = (await InventoryAPI.adjust(payload)) as InventoryAdjustmentResponse;

      setSuccessMsg(true);
      await upsertProduct(result?.product ?? optimisticProduct);
      setSingleIdempotencyKey(uuid());
      void fetchAdjustmentsHistory();
      setTimeout(() => {
        setSuccessMsg(false);
        setSelectedProduct(null);
        setSearch('');
      }, 2000);
    } catch (err) {
      if (err instanceof AppError && err.status === 0) {
        await enqueue({
          endpoint: '/inventory/adjust',
          method: 'POST',
          payload,
          idempotencyKey: singleIdempotencyKey,
          rollback: { type: 'product_update_optimistic', previousProduct: p },
        });
        await upsertProduct(optimisticProduct);
        setSuccessMsg(true);
        setSingleIdempotencyKey(uuid());
        notify.info('تم حفظ التسوية محلياً وسيتم ترحيلها للخادم فور عودة الاتصال.');
        setTimeout(() => {
          setSuccessMsg(false);
          setSelectedProduct(null);
          setSearch('');
        }, 2000);
      } else {
        logger.error(err);
        notify.error(err instanceof AppError ? err.message : 'خطأ في الاتصال بالخادم.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Bulk Reconciliation Functions
  const addBulkItem = useCallback((p: Product) => {
    setBulkItems(prev => {
      if (prev.some((item: BulkItem) => item.productId === p.id)) return prev;
      return [
        ...prev,
        {
          product: p,
          productId: p.id,
          shopStock: p.shopStock,
          warehouseStock: p.warehouseStock,
          buyPrice: p.buyPrice,
        },
      ];
    });
    setBulkSearch('');
  }, []);

  const matchProductByScan = useCallback(
    (codeOrDetail: string | Partial<Product>): ParsedScaleBarcodeResult | null => {
      if (typeof codeOrDetail === 'string') {
        const clean = codeOrDetail.trim();
        if (!clean) return null;
        return parseBarcodeOrScale(clean, products);
      }
      if (codeOrDetail.id != null) {
        const byId = products.find((p: Product) => String(p.id) === String(codeOrDetail.id));
        if (byId) return { product: byId, qty: 1, isScale: false };
      }
      if (codeOrDetail.barcode) {
        return parseBarcodeOrScale(codeOrDetail.barcode, products);
      }
      return null;
    },
    [products]
  );

  const handleBarcodeScan = useCallback(
    (codeOrDetail: string | Partial<Product>) => {
      const resolved = matchProductByScan(codeOrDetail);
      if (!resolved) {
        posSounds.playError();
        const label = typeof codeOrDetail === 'string' ? codeOrDetail : codeOrDetail.barcode || '';
        if (label) {
          notify.warning(`لم يتم العثور على صنف بالباركود: ${label}`);
        }
        return;
      }
      const matched = resolved.product;
      posSounds.playAdd();
      if (activeTab === 'single') {
        selectProductRecord(matched);
      } else if (activeTab === 'bulk') {
        addBulkItem(matched);
      } else if (activeTab === 'transfer') {
        setTransferProductId(String(matched.id));
        setTransferSearch(matched.name);
        if (resolved.batchNumber) {
          setTransferBatchNo(resolved.batchNumber);
        }
        if (resolved.qty > 1) {
          setTransferQty(String(resolved.qty));
        }
      }
    },
    [matchProductByScan, activeTab, selectProductRecord, addBulkItem]
  );

  const scannerEnabled =
    (activeTab === 'single' || activeTab === 'bulk' || activeTab === 'transfer') &&
    !isCameraScannerOpen &&
    !showBulkConfirmModal;

  useBarcodeScanner(code => {
    if (
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
    ) {
      return;
    }
    handleBarcodeScan(code);
  }, scannerEnabled);

  useEffect(() => {
    if (!scannerEnabled) return;
    const handlePhoneScan = (event: Event) => {
      if (
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
      ) {
        return;
      }
      const detail = (event as CustomEvent<Partial<Product> | undefined>).detail;
      if (detail) {
        handleBarcodeScan(detail);
      }
    };
    window.addEventListener('phone_scan_barcode', handlePhoneScan);
    return () => window.removeEventListener('phone_scan_barcode', handlePhoneScan);
  }, [scannerEnabled, handleBarcodeScan]);

  const removeBulkItem = (productId: string | number) => {
    setBulkItems(bulkItems.filter((item: BulkItem) => item.productId !== productId));
  };

  const updateBulkItemStock = (
    productId: string | number,
    field: 'shopStock' | 'warehouseStock',
    val: number
  ) => {
    setBulkItems(
      bulkItems.map((item: BulkItem) => {
        if (item.productId === productId) {
          return { ...item, [field]: val };
        }
        return item;
      })
    );
  };

  const bulkSummary = React.useMemo(() => {
    return computeBulkReconciliationSummary(
      bulkItems.map(item => ({
        systemShop: item.product.shopStock,
        systemWarehouse: item.product.warehouseStock,
        countedShop: item.shopStock,
        countedWarehouse: item.warehouseStock,
        buyPrice: item.buyPrice,
      }))
    );
  }, [bulkItems]);

  const handleBulkSubmit = async () => {
    if (bulkItems.length === 0) return;
    setIsBulkSubmitting(true);
    const payload = {
      idempotencyKey: bulkIdempotencyKey,
      reason: 'جرد جماعي',
      reconciliationItems: bulkItems.map((item: BulkItem) => ({
        productId: item.productId,
        shopStock: item.shopStock,
        warehouseStock: item.warehouseStock,
        baseShop: item.product.shopStock,
        baseWarehouse: item.product.warehouseStock,
        buyPrice: item.buyPrice,
      })),
    };

    const optimisticProducts: Product[] = bulkItems.map((item: BulkItem) => {
      const nextTotal = item.shopStock + item.warehouseStock;
      const threshold = getProductThreshold(item.product);
      return {
        ...item.product,
        shopStock: item.shopStock,
        warehouseStock: item.warehouseStock,
        status: nextTotal <= 0 ? 'out' : threshold > 0 && nextTotal <= threshold ? 'low' : 'good',
      };
    });

    try {
      const data = await apiFetch<InventoryAdjustmentResponse>('/api/inventory/reconcile', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data.success) {
        await updateProductsDelta(
          Array.isArray(data.products) && data.products.length > 0
            ? data.products
            : optimisticProducts
        );
        setBulkSuccess(true);
        setBulkItems([]);
        setShowBulkConfirmModal(false);
        setBulkIdempotencyKey(uuid());
        void fetchAdjustmentsHistory();
        setTimeout(() => setBulkSuccess(false), 2000);
      } else {
        notify.error('خطأ في معالجة الطلب: ' + (data.error || 'خطأ غير معروف'));
      }
    } catch (err) {
      if (err instanceof AppError && err.status === 0) {
        await enqueue({
          endpoint: '/api/inventory/reconcile',
          method: 'POST',
          payload,
          idempotencyKey: bulkIdempotencyKey,
        });
        await updateProductsDelta(optimisticProducts);
        setBulkSuccess(true);
        setBulkItems([]);
        setShowBulkConfirmModal(false);
        setBulkIdempotencyKey(uuid());
        notify.info('تم حفظ الجرد الجماعي محلياً وسيتم ترحيله فور عودة الاتصال.');
        setTimeout(() => setBulkSuccess(false), 2000);
      } else {
        logger.error(err);
        notify.error(err instanceof AppError ? err.message : 'خطأ في الاتصال بالخادم.');
      }
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  // Fetch Ledger Log
  const fetchLedger = useCallback(async () => {
    setIsLedgerLoading(true);
    setLedgerError(null);
    try {
      const data = await apiFetch<LedgerRow[] | { items?: LedgerRow[]; entries?: LedgerRow[] }>(
        '/api/inventory/ledger'
      );
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.entries)
            ? data.entries
            : [];
      setLedgerEntries(list);
    } catch (err) {
      logger.error(err);
      setLedgerError(err instanceof Error ? err.message : 'تعذر تحميل دفتر قيود المخزن من الخادم');
    } finally {
      setIsLedgerLoading(false);
    }
  }, []);

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedQty = Number(transferQty);
    const validation = validateStockTransferRequest({
      product: selectedTransferProduct,
      fromLocation: transferFromLoc,
      quantity: parsedQty,
    });
    if (!validation.valid) {
      notify.warning(validation.message);
      return;
    }
    if (!selectedTransferProduct) return;

    setIsTransferSubmitting(true);
    const payload = buildStockTransferPayload({
      productId: selectedTransferProduct.id,
      fromLocation: transferFromLoc,
      quantity: parsedQty,
      batchNumber: transferBatchNo || undefined,
      reason: transferReason || undefined,
      idempotencyKey: transferIdemKey,
    });

    const shopDelta = Number(payload.shopDelta) || 0;
    const warehouseDelta = Number(payload.warehouseDelta) || 0;
    const optimisticProduct: Product = {
      ...selectedTransferProduct,
      shopStock: (selectedTransferProduct.shopStock || 0) + shopDelta,
      warehouseStock: (selectedTransferProduct.warehouseStock || 0) + warehouseDelta,
    };

    try {
      const res = (await InventoryAPI.packUnpack(payload)) as { product?: Product };
      await upsertProduct(res?.product ?? optimisticProduct);
      notify.success('تم تنفيذ التحويل الداخلي وتحديث المخزون بنجاح');
      setTransferQty('');
      setTransferBatchNo('');
      setTransferReason('');
      setTransferIdemKey(uuid());
    } catch (err) {
      if (err instanceof AppError && err.status === 0) {
        await enqueue({
          endpoint: '/api/inventory/pack-unpack',
          method: 'POST',
          payload,
          idempotencyKey: transferIdemKey,
          rollback: { type: 'product_update_optimistic', previousProduct: selectedTransferProduct },
        });
        await upsertProduct(optimisticProduct);
        notify.info('تم حفظ التحويل محلياً وسيتم ترحيله فور عودة الاتصال');
        setTransferQty('');
        setTransferBatchNo('');
        setTransferIdemKey(uuid());
      } else {
        const apiErr = err as { status?: number; payload?: { code?: string } | null } | null;
        if (apiErr?.status === 409 && apiErr?.payload?.code === 'EXPIRED_BATCH_TRANSFER_BLOCKED') {
          const confirmed = await notify.confirm(
            'تنبيه: الدفعة المحددة منتهية الصلاحية. هل تريد تأكيد تحويلها على مسؤوليتك؟'
          );
          if (confirmed) {
            try {
              const forcedKey = uuid();
              const forcedRes = (await InventoryAPI.packUnpack({
                ...payload,
                allowExpired: true,
                idempotencyKey: forcedKey,
              })) as { product?: Product };
              await upsertProduct(forcedRes?.product ?? optimisticProduct);
              notify.success('تم تنفيذ التحويل الداخلي وتحديث المخزون بنجاح');
              setTransferQty('');
              setTransferBatchNo('');
              setTransferReason('');
              setTransferIdemKey(uuid());
            } catch (forcedErr) {
              notifyError(forcedErr, 'تعذر تنفيذ التحويل الداخلي');
            }
          }
          return;
        }
        notifyError(err, 'تعذر تنفيذ التحويل الداخلي');
      }
    } finally {
      setIsTransferSubmitting(false);
    }
  };

  // Fetch Valuation Data
  const fetchValuation = async () => {
    setIsValuationLoading(true);
    setValuationError(null);
    try {
      const data = await apiFetch<ValuationData>('/api/inventory/valuation');
      setValuationData(data);
    } catch (err) {
      logger.error(err);
      setValuationError(err instanceof Error ? err.message : 'تعذر تحميل تقييم المخزون المالي');
    } finally {
      setIsValuationLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'single') {
      let active = true;
      void apiFetch<{ adjustments?: AdjustmentHistoryRow[] }>('/api/inventory/adjustments')
        .then(data => {
          if (active && data && Array.isArray(data.adjustments)) {
            setAdjustmentsHistory(data.adjustments);
          }
        })
        .catch(err => {
          if (active) logger.error('Error loading adjustment history:', err);
        });
      return () => {
        active = false;
      };
    }
    if (activeTab === 'ledger') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchLedger();
    } else if (activeTab === 'valuation') {
      fetchValuation();
    }
  }, [activeTab, fetchLedger]);

  useEffect(() => {
    const onStockLedgerUpdated = () => {
      if (activeTab === 'ledger') {
        void fetchLedger();
      } else if (activeTab === 'single') {
        void fetchAdjustmentsHistory();
      }
    };
    window.addEventListener('stock-ledger-updated', onStockLedgerUpdated);
    return () => window.removeEventListener('stock-ledger-updated', onStockLedgerUpdated);
  }, [activeTab, fetchLedger, fetchAdjustmentsHistory]);

  return (
    <div className="space-y-6">
      {/* Tabs Header */}
      <div className="flex bg-slate-100 dark:bg-slate-800 p-1.5 rounded-2xl max-w-5xl mx-auto border border-slate-200 dark:border-slate-700 overflow-x-auto">
        <button
          onClick={() => setActiveTab('single')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'single'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Save className="w-4 h-4" />
          <span>تسوية صنف</span>
        </button>
        <button
          onClick={() => setActiveTab('bulk')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'bulk'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Check className="w-4 h-4" />
          <span>تسوية جماعية (جرد)</span>
        </button>
        <button
          onClick={() => setActiveTab('transfer')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'transfer'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>تحويل داخلي</span>
        </button>
        <button
          onClick={() => setActiveTab('ledger')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'ledger'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>دفتر قيود المخزن</span>
        </button>
        <button
          onClick={() => setActiveTab('valuation')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'valuation'
              ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>تقييم المخزون المالي</span>
        </button>
      </div>

      {/* Tab 1: Single Reconciliation */}
      {activeTab === 'single' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm max-w-3xl mx-auto">
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 mb-6">
              تسوية جرد صنف منفرد
            </h2>

            <div className="mb-6 relative">
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
                البحث عن المنتج لتسويته
              </label>
              <div className="relative flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 w-5 h-5" />
                  <input
                    type="text"
                    placeholder="اكتب اسم المنتج أو الباركود..."
                    className="w-full pl-4 pr-10 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    value={search}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setSearch(e.target.value);
                      setSelectedProduct(null);
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsCameraScannerOpen(true)}
                  title="مسح الباركود بالكاميرا"
                  className="px-4 py-3 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl flex items-center justify-center transition-colors shrink-0"
                >
                  <Camera className="w-5 h-5" />
                </button>
              </div>

              {search && !selectedProduct && (
                <div className="absolute z-10 top-full mt-2 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                  {filteredProducts.map((p: Product) => (
                    <div
                      key={p.id}
                      onClick={() => handleSelect(p.id)}
                      className="p-3 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer flex items-center justify-between border-b border-slate-50 dark:border-slate-800 last:border-0"
                    >
                      <span className="font-bold text-slate-800 dark:text-slate-100">{p.name}</span>
                      <span className="text-sm font-mono text-slate-500 dark:text-slate-400">
                        محل: {p.shopStock} | مخزن: {p.warehouseStock}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedProduct && (
              <form
                onSubmit={handleAuditSubmit}
                className="space-y-6 animate-in fade-in slide-in-from-top-4"
              >
                <div className="grid grid-cols-2 gap-6 bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-100 dark:border-slate-800">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      الجرد الفعلي للمحل
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={auditForm.actualShopStock}
                      onKeyDown={guardNumericInputAgainstScannerBurst}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        if (scannerBurstRef.current.rapidCount >= 6) return;
                        setAuditForm({ ...auditForm, actualShopStock: Number(e.target.value) });
                      }}
                      className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      الجرد الفعلي للمستودع
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={auditForm.actualWarehouseStock}
                      onKeyDown={guardNumericInputAgainstScannerBurst}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        if (scannerBurstRef.current.rapidCount >= 6) return;
                        setAuditForm({
                          ...auditForm,
                          actualWarehouseStock: Number(e.target.value),
                        });
                      }}
                      className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      سبب التسوية / الفارق
                    </label>
                    <select
                      value={auditForm.reason}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setAuditForm({ ...auditForm, reason: e.target.value })
                      }
                      className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100"
                    >
                      <option value="عجز جرد">عجز جرد (نقص غير مبرر)</option>
                      <option value="تلف">تلف / انتهاء صلاحية</option>
                      <option value="استهلاك داخلي">استهلاك داخلي (عمال)</option>
                      <option value="سرقة">سرقة / ضياع</option>
                      <option value="فائض جرد">فائض جرد (زيادة غير مبررة)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      القيمة المالية المحسوبة للتسوية (دج)
                    </label>
                    <div
                      dir="ltr"
                      className={`w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono font-bold text-right ${
                        estimatedAdjustmentValue < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : estimatedAdjustmentValue > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {formatDZD(estimatedAdjustmentValue)}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-70"
                >
                  {successMsg ? (
                    <>
                      <Check className="w-5 h-5" /> تمت التسوية بنجاح
                    </>
                  ) : (
                    <>
                      <Save className="w-5 h-5" /> اعتماد التسوية والتأثير المحاسبي
                    </>
                  )}
                </button>
              </form>
            )}
          </div>

          {/* History */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm max-w-3xl mx-auto">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <History className="w-6 h-6 text-slate-400 dark:text-slate-500" />
                <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
                  سجل التسويات الأخيرة
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void fetchAdjustmentsHistory()}
                disabled={isHistoryLoading}
                className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-all"
                title="تحديث السجل"
              >
                <RefreshCw className={`w-4 h-4 ${isHistoryLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="space-y-3">
              {adjustmentsHistory.length > 0
                ? adjustmentsHistory.slice(0, 10).map((adj: AdjustmentHistoryRow) => {
                    const matchedProd = products.find(
                      (pr: Product) => String(pr.id) === String(adj.productId)
                    );
                    const totalDiff =
                      (adj.diffShop ?? adj.shopDiff ?? 0) +
                      (adj.diffWarehouse ?? adj.warehouseDiff ?? 0);
                    return (
                      <div
                        key={adj.id}
                        className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 rounded-xl flex items-center justify-between"
                      >
                        <div>
                          <p className="font-bold text-slate-800 dark:text-slate-100">
                            {matchedProd?.name || `منتج #${adj.productId}`}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            السبب: {adj.reason || 'تسوية'} | التاريخ:{' '}
                            {new Date(adj.created_at).toLocaleString('ar-DZ')}
                          </p>
                        </div>
                        <div className="text-left">
                          <p
                            className={`font-bold ${totalDiff < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}
                          >
                            {totalDiff > 0 ? '+' : ''}
                            {totalDiff} حبة
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {formatDZD(Number(adj.valueDiff || 0))}
                          </p>
                        </div>
                      </div>
                    );
                  })
                : documents
                    .filter((d: ErpDocument) => d.type === 'scrap')
                    .slice(0, 5)
                    .map((doc: ErpDocument) => {
                      const parsedDetails = parseScrapDetails(doc.details);
                      const diff = parsedDetails.diff ?? 0;
                      return (
                        <div
                          key={doc.id}
                          className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 rounded-xl flex items-center justify-between"
                        >
                          <div>
                            <p className="font-bold text-slate-800 dark:text-slate-100">
                              {parsedDetails.productName || 'تسوية مخزون'}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              السبب: {parsedDetails.reason || 'تحديث'} | التاريخ:{' '}
                              {new Date(doc.date).toLocaleString('ar-DZ')}
                            </p>
                          </div>
                          <div className="text-left">
                            <p
                              className={`font-bold ${diff < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}
                            >
                              {diff > 0 ? '+' : ''}
                              {diff} حبة
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {doc.amount.toLocaleString()} دج
                            </p>
                          </div>
                        </div>
                      );
                    })}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Bulk Reconciliation */}
      {activeTab === 'bulk' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm max-w-4xl mx-auto space-y-6">
          <div>
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
              تسوية المخزون الجماعية (جرد المخازن)
            </h2>
            <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
              امسح الباركود أو ابحث عن المنتجات وأدخل كمياتها الفعلية لحساب الفروقات بشكل جماعي.
            </p>
          </div>

          <div className="relative flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 w-5 h-5" />
              <input
                type="text"
                placeholder="ابحث بالاسم أو الباركود لإضافة صنف للجرد..."
                className="w-full pl-4 pr-10 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                value={bulkSearch}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBulkSearch(e.target.value)}
              />
            </div>
            <button
              type="button"
              onClick={() => setIsCameraScannerOpen(true)}
              title="مسح الباركود بالكاميرا"
              className="px-4 py-3 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl flex items-center justify-center transition-colors shrink-0"
            >
              <Camera className="w-5 h-5" />
            </button>
            {bulkSearch && (
              <div className="absolute z-10 top-full mt-2 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                {filteredBulkProducts.map((p: Product) => (
                  <div
                    key={p.id}
                    onClick={() => addBulkItem(p)}
                    className="p-3 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer flex items-center justify-between border-b border-slate-50 dark:border-slate-800 last:border-0"
                  >
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-100 block">
                        {p.name}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">
                        {p.barcode}
                      </span>
                    </div>
                    <span className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-1 rounded-lg">
                      إضافة للجرد
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {bulkItems.length > 0 ? (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 text-sm border-b border-slate-200 dark:border-slate-700">
                    <th className="p-3 font-semibold">المنتج</th>
                    <th className="p-3 font-semibold text-center">النظام (محل / مخزن)</th>
                    <th className="p-3 font-semibold text-center">الفعلي (المحل)</th>
                    <th className="p-3 font-semibold text-center">الفعلي (المخزن)</th>
                    <th className="p-3 font-semibold text-center">الفارق</th>
                    <th className="p-3 font-semibold text-center">قيمة الفارق</th>
                    <th className="p-3 font-semibold text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {bulkItems.map((item: BulkItem) => {
                    const systemTotal = item.product.shopStock + item.product.warehouseStock;
                    const actualTotal = item.shopStock + item.warehouseStock;
                    const variance = actualTotal - systemTotal;
                    const varianceValue = variance * item.buyPrice;

                    return (
                      <tr
                        key={item.productId}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <td className="p-3">
                          <span className="font-bold text-slate-800 dark:text-slate-100 block">
                            {item.product.name}
                          </span>
                          <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">
                            {item.product.barcode}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono text-slate-700 dark:text-slate-300">
                          {item.product.shopStock} / {item.product.warehouseStock}
                        </td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            step="any"
                            value={item.shopStock}
                            onKeyDown={guardNumericInputAgainstScannerBurst}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                              if (scannerBurstRef.current.rapidCount >= 6) return;
                              updateBulkItemStock(
                                item.productId,
                                'shopStock',
                                Number(e.target.value)
                              );
                            }}
                            className="w-20 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-center font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            step="any"
                            value={item.warehouseStock}
                            onKeyDown={guardNumericInputAgainstScannerBurst}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                              if (scannerBurstRef.current.rapidCount >= 6) return;
                              updateBulkItemStock(
                                item.productId,
                                'warehouseStock',
                                Number(e.target.value)
                              );
                            }}
                            className="w-20 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-center font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td
                          className={`p-3 text-center font-bold ${variance < 0 ? 'text-rose-600 dark:text-rose-400' : variance > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                        <td
                          className={`p-3 text-center font-bold ${varianceValue < 0 ? 'text-rose-600 dark:text-rose-400' : varianceValue > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`}
                        >
                          {varianceValue.toLocaleString()} دج
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => removeBulkItem(item.productId)}
                            className="p-1.5 text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center p-12 bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl text-slate-400 dark:text-slate-500">
              <AlertCircle className="w-12 h-12 mb-3" />
              <p className="font-semibold text-slate-700 dark:text-slate-300">
                قائمة الجرد فارغة حالياً.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                ابحث عن أصناف وقم بإضافتها للبدء بالجرد.
              </p>
            </div>
          )}

          {bulkItems.length > 0 && (
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <button
                onClick={() => setShowBulkConfirmModal(true)}
                disabled={isBulkSubmitting}
                className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md disabled:opacity-70 flex items-center gap-2 transition-all active:scale-95"
              >
                {bulkSuccess ? (
                  <>
                    <Check className="w-5 h-5" /> تم اعتماد الجرد بنجاح
                  </>
                ) : (
                  <>
                    <Save className="w-5 h-5" /> اعتماد تسوية القائمة بالكامل
                  </>
                )}
              </button>
            </div>
          )}

          {/* Bulk Reconciliation Confirmation Modal */}
          <Modal
            isOpen={showBulkConfirmModal}
            onClose={() => setShowBulkConfirmModal(false)}
            title={
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-800 dark:text-slate-100">
                    مراجعة واعتماد التسوية الجماعية
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                    يرجى التحقق من ملخص الفروقات قبل تحديث المخزون
                  </p>
                </div>
              </div>
            }
            maxWidth="max-w-lg"
          >
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold mb-1">
                    الأصناف المعدلة
                  </p>
                  <p className="text-lg font-black text-slate-800 dark:text-slate-100">
                    {bulkSummary.changedItemsCount} من أصل {bulkSummary.totalItems}
                  </p>
                </div>

                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-100 dark:border-emerald-900/40">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold mb-1">
                    إجمالي الفائض (+)
                  </p>
                  <p className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                    +{bulkSummary.totalSurplusQty} حبة
                  </p>
                </div>

                <div className="p-3 bg-rose-50 dark:bg-rose-950/30 rounded-xl border border-rose-100 dark:border-rose-900/40">
                  <p className="text-xs text-rose-700 dark:text-rose-400 font-semibold mb-1">
                    إجمالي العجز (-)
                  </p>
                  <p className="text-lg font-black text-rose-600 dark:text-rose-400">
                    -{bulkSummary.totalDeficitQty} حبة
                  </p>
                </div>

                <div className="p-3 bg-indigo-50 dark:bg-indigo-950/30 rounded-xl border border-indigo-100 dark:border-indigo-900/40">
                  <p className="text-xs text-indigo-700 dark:text-indigo-400 font-semibold mb-1">
                    صافي الأثر المالي
                  </p>
                  <p
                    className={`text-lg font-black ${
                      bulkSummary.netVarianceValue >= 0
                        ? 'text-indigo-700 dark:text-indigo-300'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatDZD(bulkSummary.netVarianceValue)}
                  </p>
                </div>
              </div>

              <p className="text-xs bg-amber-50 dark:bg-amber-950/40 p-3 rounded-xl border border-amber-200/60 dark:border-amber-900/40 text-amber-800 dark:text-amber-300">
                تنبيه: سيتم تسجيل هذه التسوية في دفتر قيود المخزن وتحديث أرصدة المحل والمستودع
                فورياً لكافة الأصناف المدرجة.
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBulkConfirmModal(false)}
                  className="px-5 py-2.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold rounded-xl transition-colors"
                >
                  إلغاء ومراجعة
                </button>
                <button
                  type="button"
                  onClick={handleBulkSubmit}
                  disabled={isBulkSubmitting}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md disabled:opacity-50 flex items-center gap-2 transition-all active:scale-95"
                >
                  {isBulkSubmitting ? 'جاري الاعتماد...' : 'تأكيد التسوية والترحيل'}
                </button>
              </div>
            </div>
          </Modal>
        </div>
      )}

      {/* Tab: Internal Transfer (Warehouse <-> Shop) */}
      {activeTab === 'transfer' && (
        <StockTransferTab
          transferFromLoc={transferFromLoc}
          setTransferFromLoc={setTransferFromLoc}
          transferSearch={transferSearch}
          setTransferSearch={setTransferSearch}
          transferProductId={transferProductId}
          setTransferProductId={setTransferProductId}
          filteredTransferProducts={filteredTransferProducts}
          selectedTransferProduct={selectedTransferProduct}
          transferQty={transferQty}
          setTransferQty={setTransferQty}
          transferBatchNo={transferBatchNo}
          setTransferBatchNo={setTransferBatchNo}
          transferReason={transferReason}
          setTransferReason={setTransferReason}
          setTransferIdemKey={setTransferIdemKey}
          isTransferSubmitting={isTransferSubmitting}
          onTransferSubmit={handleTransferSubmit}
        />
      )}

      {/* Tab 3: Stock Ledger Log */}
      {activeTab === 'ledger' && (
        <StockLedgerTab
          ledgerEntries={ledgerEntries}
          isLedgerLoading={isLedgerLoading}
          ledgerError={ledgerError}
          ledgerFilter={ledgerFilter}
          setLedgerFilter={setLedgerFilter}
          onRefreshLedger={fetchLedger}
        />
      )}

      {/* Tab 4: Inventory Valuation Report */}
      {activeTab === 'valuation' && (
        <StockValuationTab
          valuationData={valuationData}
          isValuationLoading={isValuationLoading}
          valuationError={valuationError}
          onRefreshValuation={fetchValuation}
        />
      )}
      <BarcodeScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onScan={code => handleBarcodeScan(code)}
        title={
          activeTab === 'bulk'
            ? 'مسح الباركود لإضافة صنف للجرد الجماعي'
            : 'مسح الباركود لتسوية الصنف'
        }
      />
    </div>
  );
}
