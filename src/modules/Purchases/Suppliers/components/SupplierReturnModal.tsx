import React, { useState, useMemo } from 'react';
import {
  Undo2,
  PackageMinus,
  Search,
  Plus,
  Trash2,
  Printer,
  Truck,
  CheckCircle2,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { formatDZD } from '../../../../shared/utils/format';
import { warehouseEnabled } from '../../../../shared/config/features';
import { sumMoney, lineTotal } from '../../../../core/financial/money';
import { escapeHtml } from '../../../../shared/utils/escapeHtml';
import type { Product, ErpDocument } from '../../../../shared/types';
import type { Supplier } from '../../../../data/procurementTypes';
import { uuid } from '../../../../lib/uuid';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';
import {
  getAdditionalBarcodes,
  getPackTiers,
  parseBarcodeOrScale,
} from '../../../../shared/utils/scaleBarcode';

export type ReturnReason =
  | 'تالف / كسر'
  | 'منتهي الصلاحية'
  | 'قريب من الانتهاء'
  | 'طلب خاطئ / فائض'
  | 'عيب تصنيع / غير مطابق'
  | 'أخرى';

export interface ReturnItemRow {
  id: string;
  productId?: string | number;
  barcode?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  total: number;
  reason: ReturnReason;
  location?: 'shop' | 'warehouse';
}

interface SupplierReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  suppliers: Supplier[];
  products: Product[];
  initialSupplierId?: string | number;
  onSaveReturn: (
    returnDoc: ErpDocument,
    updatedProducts: Product[],
    printReceipt?: boolean
  ) => Promise<void> | void;
}

const RETURN_REASONS: ReturnReason[] = [
  'تالف / كسر',
  'منتهي الصلاحية',
  'قريب من الانتهاء',
  'طلب خاطئ / فائض',
  'عيب تصنيع / غير مطابق',
  'أخرى',
];

export const SupplierReturnModal: React.FC<SupplierReturnModalProps> = ({
  isOpen,
  onClose,
  suppliers,
  products,
  initialSupplierId,
  onSaveReturn,
}) => {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | number>(
    initialSupplierId || (suppliers[0]?.id ?? '')
  );

  const [returnRef, setReturnRef] = useState<string>(() => {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(100 + Math.random() * 900);
    return `BR-${today}-${rand}`;
  });

  const [driverName, setDriverName] = useState<string>('');
  const [driverPlate, setDriverPlate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [items, setItems] = useState<ReturnItemRow[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // حقول إضافة سطر جديد
  const [productSearch, setProductSearch] = useState<string>('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [itemLocation, setItemLocation] = useState<'warehouse' | 'shop'>(
    warehouseEnabled ? 'warehouse' : 'shop'
  );
  const [itemQty, setItemQty] = useState<string>('1');
  const [itemUnitPrice, setItemUnitPrice] = useState<string>('');
  const [itemReason, setItemReason] = useState<ReturnReason>('تالف / كسر');

  const wasOpenRef = React.useRef<boolean>(isOpen);
  React.useEffect(() => {
    const justOpened = !wasOpenRef.current && isOpen;
    wasOpenRef.current = isOpen;
    if (justOpened) {
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const rand = Math.floor(100 + Math.random() * 900);
      setSelectedSupplierId(initialSupplierId || (suppliers[0]?.id ?? ''));
      setReturnRef(`BR-${today}-${rand}`);
      setNotes('');
      setItems([]);
      setSelectedProduct(null);
      setProductSearch('');
      setItemQty('1');
      setItemUnitPrice('');
    }
  }, [isOpen, initialSupplierId, suppliers]);

  // تحديث بيانات السائق التلقائية عند تغيير المورد
  const currentSupplier = useMemo(() => {
    return suppliers.find(s => String(s.id) === String(selectedSupplierId)) || null;
  }, [suppliers, selectedSupplierId]);

  // تعبئة بيانات السائق والشاحنة من المورد المحدد إن لم تكن معدلة يدوياً
  React.useEffect(() => {
    if (currentSupplier) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (currentSupplier.driverName) setDriverName(currentSupplier.driverName);
      if (currentSupplier.driverPlate) setDriverPlate(currentSupplier.driverPlate);
    }
  }, [currentSupplier]);

  // تصفية المنتجات المقترحة للبحث
  const suggestedProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        p =>
          (p.name && p.name.toLowerCase().includes(q)) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.wholesaleBarcode && p.wholesaleBarcode.toLowerCase().includes(q)) ||
          getAdditionalBarcodes(p).some(b => b.toLowerCase().includes(q)) ||
          getPackTiers(p).some(t => t.barcode.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [products, productSearch]);

  const handleSelectProduct = (prod: Product) => {
    setSelectedProduct(prod);
    setProductSearch(prod.name);
    setItemUnitPrice(String(prod.buyPrice || 0));
  };

  useBarcodeScanner(scannedCode => {
    const resolved = parseBarcodeOrScale(scannedCode, products);
    if (!resolved) {
      posSounds.playError();
      notify.warning(`لم يتم العثور على صنف بالباركود: ${scannedCode}`);
      return;
    }
    handleSelectProduct(resolved.product);
    if (resolved.packUnits && resolved.packUnits > 1) {
      setItemQty(String(resolved.packUnits));
    }
    posSounds.playAdd();
  }, isOpen);

  const handleAddItem = () => {
    const qtyNum = parseFloat(itemQty);
    const priceNum = parseFloat(itemUnitPrice);

    if (!selectedProduct && !productSearch.trim()) {
      notify.warning('يرجى اختيار صنف أو كتابة اسم المنتج المراد إرجاعه');
      return;
    }

    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.warning('يرجى إدخال كمية إرجاع صالحة وأكبر من الصفر');
      return;
    }

    if (!Number.isFinite(priceNum) || priceNum < 0) {
      notify.warning('يرجى إدخال سعر شراء صالح للإرجاع');
      return;
    }

    const targetLoc: 'warehouse' | 'shop' = warehouseEnabled ? itemLocation : 'shop';

    if (selectedProduct && selectedProduct.id != null) {
      const alreadyQueued = items
        .filter(
          it =>
            String(it.productId) === String(selectedProduct.id) &&
            (it.location ?? (warehouseEnabled ? 'warehouse' : 'shop')) === targetLoc
        )
        .reduce((sum, it) => sum + it.qty, 0);
      const availableStock = Math.max(
        0,
        targetLoc === 'warehouse'
          ? (selectedProduct.warehouseStock ?? 0)
          : (selectedProduct.shopStock ?? 0)
      );
      if (alreadyQueued + qtyNum > availableStock) {
        notify.warning(
          targetLoc === 'warehouse'
            ? `الكمية المطلوبة للإرجاع (${alreadyQueued + qtyNum}) تتجاوز الرصيد المتوفر في المستودع (${availableStock})`
            : `الكمية المطلوبة للإرجاع (${alreadyQueued + qtyNum}) تتجاوز الرصيد المتوفر في المتجر (${availableStock})`
        );
        return;
      }
    }

    const prodName = selectedProduct ? selectedProduct.name : productSearch.trim();
    const barcode = selectedProduct ? selectedProduct.barcode : undefined;

    const rowTotal = lineTotal(priceNum, qtyNum);

    const newItem: ReturnItemRow = {
      id: uuid(),
      productId: selectedProduct?.id,
      barcode,
      productName: prodName,
      qty: qtyNum,
      unitPrice: priceNum,
      total: rowTotal,
      reason: itemReason,
      location: targetLoc,
    };

    setItems(prev => [...prev, newItem]);
    posSounds.playBeep();

    // إعادة تعيين حقول الإدخال
    setSelectedProduct(null);
    setProductSearch('');
    setItemQty('1');
    setItemUnitPrice('');
  };

  const handleDeleteItem = (id: string) => {
    setItems(prev => prev.filter(it => it.id !== id));
  };

  const grandTotal = useMemo(() => {
    return sumMoney(items.map(it => it.total));
  }, [items]);

  // طباعة وصل الإرجاع الرسمي
  const handlePrintReturnReceipt = (
    refNumber: string,
    suppName: string,
    retItems: ReturnItemRow[],
    totalVal: number,
    driver: string,
    plate: string
  ) => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      notify.error('تعذر فتح نافذة الطباعة. الرجاء السماح بالنوافذ المنبثقة.');
      return;
    }

    const dateStr = new Date().toLocaleDateString('ar-DZ', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    printWindow.document.write(`
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
        <head>
          <meta charset="utf-8">
          <title>وصل إرجاع بضاعة لمورد - ${escapeHtml(refNumber)}</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 25px; text-align: right; color: #0f172a; }
            .header { border-bottom: 2px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center; }
            .header h1 { font-size: 20px; margin: 0; color: #1e293b; }
            .badge { background: #fee2e2; color: #991b1b; padding: 4px 10px; border-radius: 8px; font-size: 12px; font-weight: bold; }
            .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; font-size: 13px; background: #f8fafc; padding: 14px; border-radius: 12px; border: 1px solid #e2e8f0; }
            .meta-grid div { margin-bottom: 4px; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 12px; }
            th { background: #f1f5f9; padding: 10px; border: 1px solid #cbd5e1; font-weight: bold; text-align: right; }
            td { padding: 9px; border: 1px solid #e2e8f0; }
            .total-box { margin-top: 20px; padding: 14px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; display: flex; justify-content: space-between; align-items: center; font-size: 15px; font-weight: bold; color: #166534; }
            .signatures { margin-top: 40px; display: grid; grid-template-columns: 1fr 1fr; gap: 40px; text-align: center; font-size: 13px; font-weight: bold; }
            .sig-box { border-top: 1px dashed #94a3b8; padding-top: 40px; }
            @media print { body { padding: 0; } }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <h1>وصل إرجاع بضاعة لمورد (Bon de Retour / Avoir)</h1>
              <span style="font-size: 12px; color: #64748b;">رقم الوصل: <strong>${escapeHtml(refNumber)}</strong> | التاريخ: ${escapeHtml(dateStr)}</span>
            </div>
            <div class="badge">إشعار دائن (تخفيض دين المورد)</div>
          </div>

          <div class="meta-grid">
            <div><strong>اسم المورد:</strong> ${escapeHtml(suppName)}</div>
            <div><strong>سائق التوزيع المستلم:</strong> ${escapeHtml(driver || '—')}</div>
            <div><strong>ترقيم الشاحنة:</strong> ${escapeHtml(plate || '—')}</div>
            <div><strong>حالة القيد:</strong> مخصوم من دفتر أستاذ ديون المورد</div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 35px; text-align: center;">#</th>
                <th>اسم المنتج / الصنف</th>
                <th style="width: 70px; text-align: center;">الكمية</th>
                <th style="width: 100px; text-align: left;">سعر الوحدة</th>
                <th style="width: 110px; text-align: left;">الإجمالي</th>
                <th style="width: 140px;">سبب الإرجاع</th>
              </tr>
            </thead>
            <tbody>
              ${retItems
                .map(
                  (it, idx) => `
                <tr>
                  <td style="text-align: center;">${idx + 1}</td>
                  <td><strong>${escapeHtml(it.productName)}</strong> ${it.barcode ? `<small style="color: #64748b;">(${escapeHtml(it.barcode)})</small>` : ''}</td>
                  <td style="text-align: center; font-weight: bold;">${it.qty}</td>
                  <td style="text-align: left; font-family: monospace;">${escapeHtml(formatDZD(it.unitPrice))}</td>
                  <td style="text-align: left; font-family: monospace; font-weight: bold;">${escapeHtml(formatDZD(it.total))}</td>
                  <td>${escapeHtml(it.reason)}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>

          <div class="total-box">
            <span>المجموع الإجمالي لقيمة المرتجعات:</span>
            <span style="font-size: 18px; font-family: monospace;">${escapeHtml(formatDZD(totalVal))}</span>
          </div>

          <div class="signatures">
            <div class="sig-box">
              ختم وتوقيع إدارة المتجر
            </div>
            <div class="sig-box">
              توقيع واستلام سائق التوزيع / المورد
            </div>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    setTimeout(() => printWindow.close(), 600);
  };

  const handleSaveAndSubmit = async (printReceipt = false) => {
    if (!selectedSupplierId) {
      notify.warning('يرجى اختيار المورد أولاً');
      return;
    }

    if (items.length === 0) {
      notify.warning('يرجى إضافة صنف واحد على الأقل للائحة المرتجعات');
      return;
    }

    try {
      setIsSubmitting(true);
      const supp = currentSupplier;
      const suppName = supp ? supp.name : 'مورد غير مسمى';

      // 1. حساب المنتجات المحدثة لخصم المخزون مع مراكمة الكميات (Map-based deduplication) وموقع الخصم
      const deltaMap = new Map<string, Product>();
      for (const item of items) {
        if (item.productId) {
          const prod = products.find(p => String(p.id) === String(item.productId));
          if (prod) {
            const key = String(prod.id);
            const base = deltaMap.get(key) ?? prod;
            const loc = item.location ?? (warehouseEnabled ? 'warehouse' : 'shop');

            const currentStock =
              loc === 'warehouse' ? (base.warehouseStock ?? 0) : (base.shopStock ?? 0);
            const newStock = Math.max(0, currentStock - item.qty);

            deltaMap.set(key, {
              ...base,
              ...(loc === 'warehouse' ? { warehouseStock: newStock } : { shopStock: newStock }),
            });
          }
        }
      }
      const deltaProducts = Array.from(deltaMap.values());

      // 2. إعداد وثيقة ErpDocument لـ supplierReturns
      const returnDoc: ErpDocument = {
        id: `RET-${Date.now()}-${uuid().slice(0, 6)}`,
        type: 'return',
        date: new Date().toISOString(),
        amount: grandTotal,
        total: grandTotal,
        supplierId: selectedSupplierId,
        supplierName: suppName,
        reference: returnRef.trim() || `BR-${Date.now()}`,
        status: 'posted',
        details: {
          items,
          driverName: driverName.trim(),
          driverPlate: driverPlate.trim(),
          notes: notes.trim(),
        },
      };

      await onSaveReturn(returnDoc, deltaProducts, printReceipt);

      if (printReceipt) {
        handlePrintReturnReceipt(
          returnDoc.reference || returnRef,
          suppName,
          items,
          grandTotal,
          driverName,
          driverPlate
        );
      }

      notify.success('تم تسجيل وصل الإرجاع وتخفيض المخزون وخصم المبلغ من دين المورد بنجاح');
      posSounds.playSuccess();
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل تسجيل وصل الإرجاع';
      notify.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-4xl"
      title={
        <div className="flex items-center gap-3 text-slate-800 dark:text-slate-100">
          <div className="p-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-100 dark:border-rose-900">
            <Undo2 size={22} />
          </div>
          <div>
            <span className="font-bold text-base sm:text-lg block">
              وصل إرجاع بضاعة لمورد (Bon de Retour / Avoir)
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              خصم السلع المرتجعة من المخزون وتخفيض رصيد دين المورد تلقائياً
            </span>
          </div>
        </div>
      }
    >
      <div className="flex flex-col flex-1 min-h-0">
        <div className="p-5 sm:p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar">
          {/* قسم بيانات المورد والوصل */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/70 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                المورد المستلم للمرتجع *
              </label>
              <select
                value={selectedSupplierId}
                onChange={e => setSelectedSupplierId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
              >
                {suppliers.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.company ? `(${s.company})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                رقم وصل الإرجاع (Réf. Bon de Retour)
              </label>
              <input
                type="text"
                value={returnRef}
                onChange={e => setReturnRef(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                dir="ltr"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1">
                  <Truck size={13} className="text-slate-400" />
                  السائق المستلم
                </label>
                <input
                  type="text"
                  placeholder="اسم السائق"
                  value={driverName}
                  onChange={e => setDriverName(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  رقم الشاحنة
                </label>
                <input
                  type="text"
                  placeholder="16-12345"
                  value={driverPlate}
                  onChange={e => setDriverPlate(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                  dir="ltr"
                />
              </div>
            </div>
          </div>

          {/* قسم إضافة الأصناف المرتجعة */}
          <div className="bg-white dark:bg-slate-850 p-4 rounded-2xl border border-slate-200/90 dark:border-slate-700/90 shadow-xs space-y-3">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block">
              إضافة صنف مراد إرجاعه للمخزون
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              {/* حقل البحث عن المنتج */}
              <div className={`${warehouseEnabled ? 'sm:col-span-3' : 'sm:col-span-5'} relative`}>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  ابحث بالاسم أو الباركود
                </label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="اكتب اسم المنتج أو امسح الباركود..."
                    value={productSearch}
                    onChange={e => {
                      setProductSearch(e.target.value);
                      setSelectedProduct(null);
                    }}
                    className="w-full h-10 pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                  />
                  <Search
                    size={16}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                </div>

                {/* قائمة الاقتراحات السريعة */}
                {suggestedProducts.length > 0 && !selectedProduct && (
                  <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                    {suggestedProducts.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectProduct(p)}
                        className="w-full p-2.5 text-right hover:bg-rose-50/50 dark:hover:bg-rose-950/30 flex items-center justify-between transition-colors text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800 dark:text-slate-100 block">
                            {p.name}
                          </span>
                          <span className="text-[10px] text-slate-400 dark:text-slate-400 font-mono">
                            المخزون الحالي:{' '}
                            {Math.max(
                              0,
                              (itemLocation === 'warehouse' ? p.warehouseStock : p.shopStock) ?? 0
                            )}{' '}
                            | سعر الشراء: {formatDZD(p.buyPrice || 0)}
                          </span>
                        </div>
                        <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 px-2 py-0.5 rounded">
                          اختيار
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* موقع الخصم عند تفعيل المستودعات */}
              {warehouseEnabled && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    موقع الخصم
                  </label>
                  <select
                    value={itemLocation}
                    onChange={e => setItemLocation(e.target.value as 'warehouse' | 'shop')}
                    className="w-full h-10 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                  >
                    <option value="warehouse">المستودع</option>
                    <option value="shop">المحل</option>
                  </select>
                </div>
              )}

              {/* الكمية */}
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  الكمية
                </label>
                <input
                  type="number"
                  min="0.1"
                  step="any"
                  value={itemQty}
                  onChange={e => setItemQty(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                />
              </div>

              {/* سعر الشراء المعتمد للإرجاع */}
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  سعر الشراء (دج)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0.00"
                  value={itemUnitPrice}
                  onChange={e => setItemUnitPrice(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                />
              </div>

              {/* سبب الإرجاع */}
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  سبب الإرجاع
                </label>
                <select
                  value={itemReason}
                  onChange={e => setItemReason(e.target.value as ReturnReason)}
                  className="w-full h-10 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
                >
                  {RETURN_REASONS.map(r => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              {/* زر الإضافة */}
              <div className="sm:col-span-1">
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="w-full h-10 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold flex items-center justify-center shadow-xs transition-colors active:scale-95"
                  title="إضافة البند لقائمة الإرجاع"
                >
                  <Plus size={18} />
                </button>
              </div>
            </div>
          </div>

          {/* جدول بنود المرتجعات */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-slate-100/80 dark:bg-slate-800 px-4 py-2.5 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                قائمة الأصناف المرتجعة ({items.length})
              </span>
              <span className="text-xs font-bold text-rose-700 dark:text-rose-400">
                إجمالي قيمة المرتجع: {formatDZD(grandTotal)}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 dark:bg-slate-850 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 font-bold">
                  <tr>
                    <th className="p-3 w-8 text-center">#</th>
                    <th className="p-3">المنتج / الصنف</th>
                    <th className="p-3 text-center">الكمية</th>
                    <th className="p-3 text-left">سعر الوحدة</th>
                    <th className="p-3 text-left">الإجمالي</th>
                    <th className="p-3">سبب الإرجاع</th>
                    <th className="p-3 w-10 text-center">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-750 text-slate-700 dark:text-slate-200 font-medium">
                  {items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="p-8 text-center text-slate-400 dark:text-slate-500 font-bold"
                      >
                        <PackageMinus className="mx-auto mb-2 opacity-40" size={32} />
                        لم تتم إضافة أي أصناف بعد. ابحث عن السلع أعلاه وأضفها للائحة المرتجع.
                      </td>
                    </tr>
                  ) : (
                    items.map((it, idx) => (
                      <tr
                        key={it.id}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="p-3 text-center font-mono text-slate-400 dark:text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="p-3">
                          <span className="font-bold text-slate-800 dark:text-slate-100 block">
                            {it.productName}
                          </span>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {it.barcode && (
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                                [{it.barcode}]
                              </span>
                            )}
                            {warehouseEnabled && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                                  it.location === 'warehouse'
                                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                    : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                                }`}
                              >
                                {it.location === 'warehouse' ? 'المستودع' : 'المحل'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3 text-center font-bold text-slate-800 dark:text-slate-100 font-mono">
                          {it.qty}
                        </td>
                        <td
                          className="p-3 text-left font-mono text-slate-600 dark:text-slate-300"
                          dir="ltr"
                        >
                          {formatDZD(it.unitPrice)}
                        </td>
                        <td
                          className="p-3 text-left font-mono font-bold text-rose-600 dark:text-rose-400"
                          dir="ltr"
                        >
                          {formatDZD(it.total)}
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold text-[10px] border border-rose-100 dark:border-rose-900">
                            {it.reason}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(it.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* إجمالي الوصل */}
            {items.length > 0 && (
              <div className="bg-rose-50/60 dark:bg-rose-950/30 p-3.5 border-t border-rose-100 dark:border-rose-900 flex justify-between items-center">
                <span className="font-bold text-slate-700 dark:text-slate-300 text-xs">
                  سيتم خصم هذا المبلغ فوراً من دين المورد في دفتر الأستاذ:
                </span>
                <span className="font-black text-lg text-rose-700 dark:text-rose-400 font-mono">
                  {formatDZD(grandTotal)}
                </span>
              </div>
            )}
          </div>

          {/* ملاحظات إضافية */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات إضافية على الوصل
            </label>
            <input
              type="text"
              placeholder="مثال: تم تسليم السلع المنتهية للموزع وسيتم خصمها من فاتورة الغد..."
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 outline-none"
            />
          </div>
        </div>

        {/* أزرار الإجراءات في التذييل */}
        <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-850 border-t border-slate-200 dark:border-slate-700 flex flex-wrap justify-between items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-xs sm:text-sm font-bold bg-slate-200/80 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl transition-all active:scale-95"
          >
            إلغاء
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSubmitting || items.length === 0}
              onClick={() => handleSaveAndSubmit(true)}
              className="px-4 py-2.5 text-xs sm:text-sm font-bold bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 rounded-xl transition-all flex items-center gap-1.5 shadow-xs disabled:opacity-50 active:scale-95"
            >
              <Printer size={15} />
              حفظ وطباعة وصل الإرجاع
            </button>

            <button
              type="button"
              disabled={isSubmitting || items.length === 0}
              onClick={() => handleSaveAndSubmit(false)}
              className="px-5 py-2.5 text-xs sm:text-sm font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-all flex items-center gap-1.5 shadow-md shadow-rose-200 dark:shadow-none disabled:opacity-50 active:scale-95"
            >
              <CheckCircle2 size={16} />
              {isSubmitting ? 'جاري التسجيل...' : 'تأكيد وقيد المرتجع'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
