import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Camera,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Plus,
  RefreshCw,
  FileText,
  TrendingUp,
  HelpCircle,
  Package,
  Layers,
  ArrowRight,
  SlidersHorizontal,
  Paperclip,
  Eye,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { notify } from '../../../../shared/notify';
import { formatDZD } from '../../../../shared/utils/format';
import { toCents, fromCents, addCents, subCents } from '../../../../core/financial/money';
import { useStore } from '../../../../store/useStore';
import { AiAPI, ProductsAPI } from '../../../../api/client';
import { uuid } from '../../../../lib/uuid';
import { UnifiedCameraCapture } from '../../../../shared/components/ocr/UnifiedCameraCapture';
import { optimizeOcrImage, stripBase64Prefix } from '../../../../shared/utils/imageOptimizer';
import type { Supplier, PurchaseOrder } from '../../../../data/procurementTypes';
import type { Product } from '../../../../shared/types';
import type { OcrInvoiceProduct } from '../../../../store/storeTypes';

export interface OcrDraftConsumedPromotion {
  entityType: 'supplier_invoice' | 'purchase_order';
  entityId: string;
}

export interface InvoiceOCRModalProps {
  isOpen: boolean;
  onClose: () => void;
  suppliers: Supplier[];
  products: Product[];
  onOrderCreated?: (order: PurchaseOrder) => void;
  initialPhoneDraft?: ScanResponseData | null;
  onDraftConsumed?: (promotion?: OcrDraftConsumedPromotion) => void;
}

export interface ReviewItem {
  id: string;
  productName: string;
  rawExtractedName?: string;
  userConfirmedMatch?: boolean;
  qty: number;
  buyPrice: number;
  total: number;
  remisePct?: number;
  freeQty?: number;
  tvaRatePct?: number;
  internalId?: string | number;
  internalName?: string;
  matchType: 'alias' | 'exact' | 'fuzzy' | 'new';
  isMathCorrected?: boolean;
  priceIncreased?: boolean;
  oldPrice?: number;
  suggestedRetailPrice?: number;
  customRetailPrice?: number;
  isNew: boolean;
  barcode?: string;
  expiryDate?: string;
  detectedPackUnits?: number;
  isPackUnpacked?: boolean;
  origPackQty?: number;
  origPackBuyPrice?: number;
}

export interface ScanResponseData {
  success: boolean;
  needsManualReview?: boolean;
  rawText?: string;
  meta?: {
    supplierName?: string;
    invoiceNumber?: string;
    date?: string;
    subtotal?: number;
    discount?: number;
    taxAmount?: number;
    stampDuty?: number;
    totalTTC?: number;
    itemsSumMismatch?: boolean;
    totalMismatch?: boolean;
    totalCalculatedItems?: number;
    duplicateInvoiceWarning?: string;
    duplicateInvoice?: {
      duplicateInvoiceId: string;
      invoiceNumber: string;
      date: string;
      totalAmountCents: number;
    } | null;
  };
  products?: Array<{
    productName: string;
    rawExtractedName?: string;
    barcode?: string | null;
    expiryDate?: string | null;
    qty: number;
    buyPrice: number;
    total: number;
    remisePct?: number | null;
    freeQty?: number | null;
    tvaRatePct?: number | null;
    internalId?: string | number;
    internalName?: string;
    matchType?: 'alias' | 'exact' | 'fuzzy' | 'new';
    isMathCorrected?: boolean;
    priceIncreased?: boolean;
    oldPrice?: number;
    suggestedRetailPrice?: number;
    isNew?: boolean;
    detectedPackUnits?: number;
    packUnits?: number | null;
  }>;
  draftId?: number;
  attachments?: Array<{
    id: string;
    file_path: string;
    mime_type: string;
    file_size?: number;
  }>;
  error?: string;
  details?: string;
}

export const InvoiceOCRModal: React.FC<InvoiceOCRModalProps> = ({
  isOpen,
  onClose,
  suppliers,
  products,
  onOrderCreated,
  initialPhoneDraft,
  onDraftConsumed,
}) => {
  const ingestOcrInvoice = useStore(state => state.ingestOcrInvoice);

  const [step, setStep] = useState<'upload' | 'scanning' | 'review'>('upload');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | number>(
    suppliers[0]?.id ?? ''
  );
  const [extractedSupplierName, setExtractedSupplierName] = useState<string>('');
  const [invoiceNumber, setInvoiceNumber] = useState<string>('');
  const [invoiceDate, setInvoiceDate] = useState<string>(
    new Date().toISOString().split('T')[0] ?? ''
  );
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [previewImages, setPreviewImages] = useState<
    Array<{ base64Data: string; mimeType: string }>
  >([]);
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [stampDuty, setStampDuty] = useState<number>(0);
  const [docMismatchWarning, setDocMismatchWarning] = useState<string | null>(null);
  const [duplicateInvoiceWarning, setDuplicateInvoiceWarning] = useState<string | null>(null);
  const [filterIssuesOnly, setFilterIssuesOnly] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [phoneDraftAttachments, setPhoneDraftAttachments] = useState<
    Array<{ id: string; file_path: string; mime_type: string; file_size?: number }>
  >([]);
  const appliedDraftRef = useRef<ScanResponseData | null>(null);

  // إعادة ضبط الحالة عند إغلاق النافذة
  const handleClose = () => {
    if (isSubmitting) return;
    appliedDraftRef.current = null;
    setStep('upload');
    setPreviewImage(null);
    setPreviewImages([]);
    setPhoneDraftAttachments([]);
    setExtractedSupplierName('');
    setItems([]);
    setDiscountAmount(0);
    setTaxAmount(0);
    setStampDuty(0);
    setDocMismatchWarning(null);
    setDuplicateInvoiceWarning(null);
    setFilterIssuesOnly(false);
    onClose();
  };

  const handleViewPhoneAttachment = async (attId: string) => {
    try {
      const clientMod = await import('../../../../api/client');
      const base = typeof clientMod.getApiBase === 'function' ? clientMod.getApiBase() : '';
      const token = typeof clientMod.getApiToken === 'function' ? clientMod.getApiToken() : null;
      const url = `${base}/api/ocr/attachments/${encodeURIComponent(attId)}/file`;
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      window.open(objectUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    } catch {
      notify.error('تعذر فتح صورة الوصل المرفقة من الهاتف.');
    }
  };

  const applyScanResponse = useCallback(
    (response: ScanResponseData) => {
      if (response.needsManualReview) {
        const excerpt = response.rawText
          ? ` — النص المستخرج: ${response.rawText.slice(0, 220)}`
          : '';
        setDocMismatchWarning(
          `تعذر هيكلة الفاتورة تلقائياً؛ يمكنك إضافة وتعديل البنود يدوياً.${excerpt}`
        );
        setItems([
          {
            id: uuid(),
            productName: '',
            qty: 1,
            buyPrice: 0,
            total: 0,
            matchType: 'new',
            isNew: true,
            suggestedRetailPrice: 0,
            customRetailPrice: 0,
          },
        ]);
        setStep('review');
        notify.warning('تعذر الهيكلة الآلية؛ يرجى مراجعة أو إدخال البنود يدوياً.');
        return;
      }

      if (!response || !response.success || !response.products) {
        throw new Error(
          response?.error || 'تعذر استخراج بيانات الفاتورة. تأكد من إعداد مفتاح Gemini API.'
        );
      }

      const rawSupplier = (response.meta?.supplierName || '').trim();
      setExtractedSupplierName(rawSupplier);

      // محاولة مطابقة المورد تلقائياً
      const matchedFromBackend = (response.meta as { matchedSupplier?: { id: string } })
        ?.matchedSupplier;
      if (matchedFromBackend && matchedFromBackend.id) {
        setSelectedSupplierId(matchedFromBackend.id);
      } else {
        const extractedLower = rawSupplier.toLowerCase();
        if (extractedLower && suppliers.length > 0) {
          const matched = suppliers.find(
            s =>
              s.name.toLowerCase().includes(extractedLower) ||
              extractedLower.includes(s.name.toLowerCase()) ||
              (s.company && s.company.toLowerCase().includes(extractedLower))
          );
          if (matched) {
            setSelectedSupplierId(matched.id);
          }
        }
      }

      if (response.meta?.invoiceNumber) {
        setInvoiceNumber(response.meta.invoiceNumber);
      }
      if (response.meta?.date) {
        setInvoiceDate(response.meta.date);
      }

      setDiscountAmount(Math.max(0, Number(response.meta?.discount) || 0));
      setTaxAmount(Math.max(0, Number(response.meta?.taxAmount) || 0));
      setStampDuty(Math.max(0, Number(response.meta?.stampDuty) || 0));
      setDuplicateInvoiceWarning(response.meta?.duplicateInvoiceWarning || null);

      if (response.meta?.totalMismatch || response.meta?.itemsSumMismatch) {
        setDocMismatchWarning(
          'تنبيه تدقيق: هناك فرق حسابي بين إجمالي الوصل المطبوع ومجموع بنود الفاتورة. يرجى مراجعة الأسعار والكميات.'
        );
      } else if (
        (response.meta?.taxAmount && response.meta.taxAmount > 0) ||
        (response.meta?.stampDuty && response.meta.stampDuty > 0)
      ) {
        setDocMismatchWarning(
          `ملاحظة ضريبية: تحتوي الفاتورة على ضريبة TVA بقيمة ${response.meta?.taxAmount || 0} دج وطابع جبائي ${response.meta?.stampDuty || 0} دج.`
        );
      }

      const parsedItems: ReviewItem[] = (response.products || []).map(p => {
        const qty = Number(p.qty) || 1;
        const buyPrice = Number(p.buyPrice) || 0;
        const lineTot =
          p.total !== undefined && Number.isFinite(Number(p.total)) && Number(p.total) >= 0
            ? Number(Number(p.total).toFixed(2))
            : Number((qty * buyPrice).toFixed(2));
        const matchedProd = p.internalId
          ? products.find(prod => String(prod.id) === String(p.internalId))
          : undefined;

        const rawPack = Number(p.detectedPackUnits ?? p.packUnits ?? 0);
        const packFromNameMatch = (p.productName || '').match(
          /(?:كرتون(?:ة)?|فاردو|صندوق|علبة|fardeau|carton|colis|bo[iî]te|bte|pack)\s*(?:[x×*]|من|de)?\s*(\d{1,3})\b|\b(\d{1,3})\s*(?:قطعة|حبة|pcs)\b/i
        );
        const regexPack = packFromNameMatch
          ? parseInt(packFromNameMatch[1] || packFromNameMatch[2] || '0', 10)
          : 0;
        const resolvedPack =
          Number.isFinite(rawPack) && rawPack >= 2 && rawPack <= 200
            ? Math.round(rawPack)
            : regexPack >= 2 && regexPack <= 200
              ? regexPack
              : undefined;

        const resolvedMatchType = p.matchType || (p.internalId ? 'exact' : 'new');
        const extractedRaw = (p.rawExtractedName || p.productName || '').trim();

        return {
          id: uuid(),
          productName: p.productName || 'صنف غير مسمى',
          rawExtractedName: extractedRaw,
          userConfirmedMatch: resolvedMatchType === 'exact' || resolvedMatchType === 'alias',
          qty,
          buyPrice,
          total: lineTot,
          ...(typeof p.remisePct === 'number' && p.remisePct > 0 ? { remisePct: p.remisePct } : {}),
          ...(typeof p.freeQty === 'number' && p.freeQty > 0 ? { freeQty: p.freeQty } : {}),
          ...(typeof p.tvaRatePct === 'number' && p.tvaRatePct >= 0
            ? { tvaRatePct: p.tvaRatePct }
            : {}),
          internalId: p.internalId,
          internalName: p.internalName || matchedProd?.name,
          matchType: resolvedMatchType,
          isMathCorrected: p.isMathCorrected,
          priceIncreased: Boolean(p.priceIncreased),
          oldPrice: p.oldPrice ?? matchedProd?.buyPrice,
          suggestedRetailPrice:
            p.suggestedRetailPrice ||
            (matchedProd ? matchedProd.sellPrice : Math.ceil(buyPrice * 1.25)),
          customRetailPrice:
            p.suggestedRetailPrice ||
            (matchedProd ? matchedProd.sellPrice : Math.ceil(buyPrice * 1.25)),
          isNew: Boolean(p.isNew ?? !p.internalId),
          barcode: p.barcode || matchedProd?.barcode,
          expiryDate: p.expiryDate || undefined,
          detectedPackUnits: resolvedPack,
          isPackUnpacked: false,
        };
      });

      setItems(parsedItems);
      setStep('review');
      notify.success(`تم استخراج ${parsedItems.length} بند بنجاح من الفاتورة.`);
    },
    [products, suppliers]
  );

  useEffect(() => {
    if (!isOpen) {
      appliedDraftRef.current = null;
      return;
    }
    if (
      initialPhoneDraft &&
      initialPhoneDraft.products &&
      appliedDraftRef.current !== initialPhoneDraft
    ) {
      appliedDraftRef.current = initialPhoneDraft;
      try {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        applyScanResponse(initialPhoneDraft);
        setPhoneDraftAttachments(
          Array.isArray(initialPhoneDraft.attachments) ? initialPhoneDraft.attachments : []
        );
      } catch {
        // ignore invalid phone draft
      }
    }
  }, [isOpen, initialPhoneDraft, applyScanResponse]);

  useEffect(() => {
    if (
      !isOpen ||
      step !== 'review' ||
      !selectedSupplierId ||
      !invoiceNumber.trim() ||
      typeof AiAPI.checkDuplicateInvoice !== 'function'
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      AiAPI.checkDuplicateInvoice(selectedSupplierId, invoiceNumber.trim())
        .then(res => {
          if (cancelled) return;
          if (res?.duplicate) {
            setDuplicateInvoiceWarning(
              `تنبيه تكرار: توجد فاتورة مسجلة مسبقاً لنفس المورد برقم "${res.duplicate.invoiceNumber}" بتاريخ ${res.duplicate.date}.`
            );
          } else {
            setDuplicateInvoiceWarning(null);
          }
        })
        .catch(() => {
          // ignore silent duplicate probe failures when offline
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, step, selectedSupplierId, invoiceNumber]);

  // إرسال الصورة (أو عدة صفحات) لنقطة نهاية الذكاء الاصطناعي
  const executeOcrScan = async (
    base64Data: string,
    mimeType: string,
    extraPages?: Array<{ base64Data: string; mimeType: string }>
  ) => {
    setStep('scanning');
    setDocMismatchWarning(null);
    setDuplicateInvoiceWarning(null);

    try {
      const response = (
        extraPages && extraPages.length > 1
          ? await AiAPI.scanInvoice(
              base64Data,
              mimeType,
              extraPages.map(p => ({ image: p.base64Data, mimeType: p.mimeType }))
            )
          : await AiAPI.scanInvoice(base64Data, mimeType)
      ) as ScanResponseData;
      applyScanResponse(response);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'فشلت معالجة الفاتورة.';
      notify.error(message);
      setStep('upload');
    }
  };

  // تحميل نموذج فاتورة جزائرية تجريبية للاختبار السريع (Demo Mock)
  const handleLoadDemoInvoice = () => {
    setStep('scanning');
    setTimeout(() => {
      // البحث عن منتجات موجودة لربطها
      const firstProd = products[0];
      const secondProd = products[1];

      const demoItems: ReviewItem[] = [
        {
          id: uuid(),
          productName: firstProd ? firstProd.name : 'زيت المائدة إيليو 5 لتر',
          qty: 24,
          buyPrice: firstProd ? firstProd.buyPrice + 50 : 650,
          total: 24 * (firstProd ? firstProd.buyPrice + 50 : 650),
          internalId: firstProd?.id,
          internalName: firstProd?.name,
          matchType: 'exact',
          priceIncreased: true,
          oldPrice: firstProd ? firstProd.buyPrice : 600,
          suggestedRetailPrice: firstProd ? firstProd.sellPrice + 60 : 750,
          customRetailPrice: firstProd ? firstProd.sellPrice + 60 : 750,
          isNew: false,
          barcode: firstProd?.barcode || '6130001001',
        },
        {
          id: uuid(),
          productName: 'طماطم مصطفى 800غ (وصل المورد)',
          rawExtractedName: 'طماطم مصطفى 800غ (وصل المورد)',
          userConfirmedMatch: true,
          qty: 48,
          buyPrice: secondProd ? secondProd.buyPrice : 180,
          total: 48 * (secondProd ? secondProd.buyPrice : 180),
          internalId: secondProd?.id,
          internalName: secondProd?.name,
          matchType: 'fuzzy',
          priceIncreased: false,
          oldPrice: secondProd ? secondProd.buyPrice : 180,
          suggestedRetailPrice: secondProd ? secondProd.sellPrice : 220,
          customRetailPrice: secondProd ? secondProd.sellPrice : 220,
          isNew: false,
          barcode: secondProd?.barcode || '6130001002',
        },
        {
          id: uuid(),
          productName: 'بسكويت شوكولاتة ماكسي كرانش 24 قطعة',
          qty: 12,
          buyPrice: 320,
          total: 12 * 320,
          matchType: 'new',
          priceIncreased: false,
          suggestedRetailPrice: 400,
          customRetailPrice: 400,
          isNew: true,
          isMathCorrected: true,
          detectedPackUnits: 24,
          isPackUnpacked: false,
        },
      ];

      setInvoiceNumber('BL-DZ-2026/894');
      setInvoiceDate(new Date().toISOString().split('T')[0] ?? '2026-11-15');
      setDiscountAmount(0);
      setTaxAmount(0);
      setStampDuty(0);
      if (suppliers[0]) {
        setSelectedSupplierId(suppliers[0].id);
      }
      setItems(demoItems);
      setDocMismatchWarning(
        'نموذج تجريبي تفاعلي: تم فحص الوصل آلياً واكتشاف زيادة في سعر شراء الزيت مع اقتراح سعر بيع جديد.'
      );
      setStep('review');
      notify.success('تم تحميل وصل الشراء التجريبي بنجاح للاختبار والمراجعة.');
    }, 700);
  };

  // تعديل سطر في جدول المراجعة
  const handleUpdateItem = (id: string, updates: Partial<ReviewItem>) => {
    setItems(prev =>
      prev.map(it => {
        if (it.id !== id) return it;
        const updated = { ...it, ...updates };
        // إعادة حساب الإجمالي إن تغيرت الكمية أو سعر الشراء
        if (updates.qty !== undefined || updates.buyPrice !== undefined) {
          updated.total = Number((updated.qty * updated.buyPrice).toFixed(2));
          // تنبيه لارتفاع السعر إن وُجد سعر قديم
          if (updated.oldPrice && updated.buyPrice > updated.oldPrice) {
            updated.priceIncreased = true;
          } else {
            updated.priceIncreased = false;
          }
        }
        return updated;
      })
    );
  };

  // ربط سطر بمنتج موجود في المخزون
  const handleLinkToProduct = (itemId: string, targetProdId: string | number) => {
    if (targetProdId === 'NEW') {
      handleUpdateItem(itemId, {
        internalId: undefined,
        internalName: undefined,
        matchType: 'new',
        isNew: true,
        userConfirmedMatch: false,
        oldPrice: undefined,
        priceIncreased: false,
      });
      return;
    }

    const prod = products.find(p => String(p.id) === String(targetProdId));
    if (!prod) return;

    const item = items.find(i => i.id === itemId);
    const buyPrice = item ? item.buyPrice : prod.buyPrice;
    const priceIncreased = buyPrice > prod.buyPrice;

    handleUpdateItem(itemId, {
      internalId: prod.id,
      internalName: prod.name,
      matchType: 'exact',
      isNew: false,
      userConfirmedMatch: true,
      oldPrice: prod.buyPrice,
      priceIncreased,
      suggestedRetailPrice: priceIncreased ? Math.ceil(buyPrice * 1.25) : prod.sellPrice,
      customRetailPrice: priceIncreased ? Math.ceil(buyPrice * 1.25) : prod.sellPrice,
      barcode: prod.barcode,
    });
  };

  // حذف سطر
  const handleDeleteItem = (id: string) => {
    setItems(prev => prev.filter(it => it.id !== id));
  };

  // تفكيك الكرتون للحبة (أو التراجع للكرتون) بنقرة واحدة مع الحفاظ على إجمالي السطر
  const handleTogglePackUnpack = (id: string) => {
    setItems(prev =>
      prev.map(it => {
        if (it.id !== id || !it.detectedPackUnits || it.detectedPackUnits < 2) return it;
        const pack = it.detectedPackUnits;
        if (!it.isPackUnpacked) {
          const nextQty = it.qty * pack;
          const nextBuy = Number((it.buyPrice / pack).toFixed(2));
          const nextRetail = Math.ceil(nextBuy * 1.25);
          return {
            ...it,
            origPackQty: it.qty,
            origPackBuyPrice: it.buyPrice,
            qty: nextQty,
            buyPrice: nextBuy,
            total: Number((nextQty * nextBuy).toFixed(2)),
            suggestedRetailPrice: nextRetail,
            customRetailPrice: nextRetail,
            isPackUnpacked: true,
          };
        }
        const restoreQty = it.origPackQty ?? Math.max(1, Math.round(it.qty / pack));
        const restoreBuy = it.origPackBuyPrice ?? Number((it.buyPrice * pack).toFixed(2));
        const restoreRetail = Math.ceil(restoreBuy * 1.25);
        return {
          ...it,
          qty: restoreQty,
          buyPrice: restoreBuy,
          total: Number((restoreQty * restoreBuy).toFixed(2)),
          suggestedRetailPrice: restoreRetail,
          customRetailPrice: restoreRetail,
          isPackUnpacked: false,
        };
      })
    );
  };

  // إضافة سطر يدوي جديد
  const handleAddManualItem = () => {
    const newItem: ReviewItem = {
      id: uuid(),
      productName: '',
      qty: 1,
      buyPrice: 0,
      total: 0,
      matchType: 'new',
      isNew: true,
      suggestedRetailPrice: 0,
      customRetailPrice: 0,
    };
    setItems(prev => [...prev, newItem]);
  };

  // الحسابات الإجمالية للبنود والضرائب بالسنتيم الدقيق
  const itemsSubtotal = useMemo(() => {
    const subtotalCents = items.reduce((sum, it) => sum + toCents(Number(it.total) || 0), 0);
    return fromCents(subtotalCents);
  }, [items]);

  const calculatedGrandTotal = useMemo(() => {
    const subtotalCents = toCents(itemsSubtotal);
    const taxCents = toCents(Math.max(0, Number(taxAmount) || 0));
    const stampCents = toCents(Math.max(0, Number(stampDuty) || 0));
    const discountCents = toCents(Math.max(0, Number(discountAmount) || 0));
    const netCents = Math.max(
      0,
      subCents(addCents(subtotalCents, taxCents, stampCents), discountCents)
    );
    return fromCents(netCents);
  }, [itemsSubtotal, discountAmount, taxAmount, stampDuty]);

  // إحصائيات المراجعة
  const stats = useMemo(() => {
    const matchedCount = items.filter(
      i => i.matchType === 'exact' || i.matchType === 'alias'
    ).length;
    const fuzzyCount = items.filter(i => i.matchType === 'fuzzy').length;
    const newCount = items.filter(i => i.isNew).length;
    const priceHikesCount = items.filter(i => i.priceIncreased).length;
    return { matchedCount, fuzzyCount, newCount, priceHikesCount };
  }, [items]);

  // تصفية البنود للمراجعة
  const displayedItems = useMemo(() => {
    if (!filterIssuesOnly) return items;
    return items.filter(
      i => i.priceIncreased || i.matchType === 'fuzzy' || i.isNew || i.isMathCorrected
    );
  }, [items, filterIssuesOnly]);

  // تأكيد وحفظ الفاتورة وتغذية المخزون عبر ingestOcrInvoice
  const handleConfirmAndIngest = async () => {
    if (!selectedSupplierId) {
      notify.warning('يرجى اختيار المورد قبل تأكيد الوصل.');
      return;
    }
    if (items.length === 0) {
      notify.warning('لا توجد بنود في الفاتورة لحفظها.');
      return;
    }

    // التحقق من صحة الأسماء والكميات
    const invalidItem = items.find(it => !it.productName.trim() || it.qty <= 0 || it.buyPrice < 0);
    if (invalidItem) {
      notify.error('يرجى التأكد من ملء اسم المنتج والكمية وسعر الشراء لجميع البنود.');
      return;
    }

    setIsSubmitting(true);
    try {
      // إعداد قائمة OcrInvoiceProduct
      const ocrProductsPayload: OcrInvoiceProduct[] = items.map(it => {
        const sellPrice =
          Number(it.customRetailPrice) > 0
            ? Number(it.customRetailPrice)
            : Number(it.suggestedRetailPrice) > 0
              ? Number(it.suggestedRetailPrice)
              : Math.ceil(it.buyPrice * 1.25);

        return {
          productId: it.isNew ? undefined : it.internalId,
          name: it.internalName || it.productName.trim(),
          barcode: it.barcode || undefined,
          qty: it.qty,
          buyPrice: it.buyPrice,
          sellPrice,
          isNew: it.isNew,
          expiryDate: it.expiryDate,
          category: 'عام',
        };
      });

      const ocrResult = await ingestOcrInvoice(
        ocrProductsPayload,
        selectedSupplierId,
        calculatedGrandTotal,
        invoiceNumber || `BL-${Date.now()}`,
        {
          invoiceDate,
          subtotalAmount: itemsSubtotal,
          discountAmount,
          taxAmount,
          stampDuty,
        }
      );

      // حفظ صور الوصل الأصلية كمرفقات رقمية رسمية مشفرة بـ SHA-256 وربطها بمعرف فاتورة المورد الفعلي
      const attachmentEntityId = ocrResult?.newInvoice?.id || ocrResult?.newPO?.id;
      const attachmentEntityType = ocrResult?.newInvoice?.id
        ? 'supplier_invoice'
        : 'purchase_order';
      if (attachmentEntityId && typeof AiAPI.attachDocument === 'function') {
        const pagesToAttach =
          previewImages.length > 0
            ? previewImages
            : previewImage
              ? [stripBase64Prefix(previewImage)]
              : [];
        for (const page of pagesToAttach) {
          if (!page.base64Data) continue;
          AiAPI.attachDocument({
            entityType: attachmentEntityType,
            entityId: attachmentEntityId,
            imageBase64: page.base64Data,
            mimeType: page.mimeType,
          }).catch(err => {
            console.warn('Failed to attach scanned invoice image:', err);
          });
        }
      }

      // التعلم التلقائي للموردين: حفظ الاسم التجاري البديل للمورد عند اختلافه عن السجل الداخلي
      const chosenSupplier = suppliers.find(s => String(s.id) === String(selectedSupplierId));
      const cleanExtractedSupplier = extractedSupplierName.trim();
      if (
        cleanExtractedSupplier &&
        chosenSupplier &&
        typeof AiAPI.saveSupplierAlias === 'function' &&
        cleanExtractedSupplier.toLowerCase() !== chosenSupplier.name.trim().toLowerCase() &&
        cleanExtractedSupplier.toLowerCase() !== (chosenSupplier.company || '').trim().toLowerCase()
      ) {
        AiAPI.saveSupplierAlias(cleanExtractedSupplier, selectedSupplierId).catch(err => {
          console.warn('Failed to auto-save supplier alias:', cleanExtractedSupplier, err);
        });
      }

      // التعلم التلقائي الآمن (يمنع تسميم item_aliases):
      // نحفظ الاسم الأصلي المستخرج (rawExtractedName) فقط عند وجود تأكيد فعلي من المستخدم أو تطابق موثق،
      // ولا نعتمد التخمين الضبابي غير المؤكد تلقائياً كمرادف دائم بثقة 100%.
      const aliasesToLearn = items
        .map(it => {
          const aliasSourceName = (it.rawExtractedName || it.productName).trim();
          if (!aliasSourceName) return null;
          if (!it.isNew && it.internalId && it.userConfirmedMatch) {
            if (aliasSourceName.toLowerCase() !== (it.internalName || '').trim().toLowerCase()) {
              return { sourceName: aliasSourceName, productId: it.internalId };
            }
          }
          if (it.isNew && aliasSourceName.toLowerCase() !== it.productName.trim().toLowerCase()) {
            const latestProducts = useStore.getState().products;
            const createdProd = latestProducts.find(
              p =>
                !String(p.id).startsWith('tmp_') &&
                ((it.barcode && String(p.barcode || '').trim() === String(it.barcode).trim()) ||
                  p.name.trim().toLowerCase() === it.productName.trim().toLowerCase())
            );
            if (createdProd) {
              return { sourceName: aliasSourceName, productId: createdProd.id };
            }
          }
          return null;
        })
        .filter((entry): entry is { sourceName: string; productId: string | number } =>
          Boolean(entry)
        );
      if (aliasesToLearn.length > 0 && typeof AiAPI.saveAlias === 'function') {
        Promise.allSettled(
          aliasesToLearn.map(entry =>
            AiAPI.saveAlias(entry.sourceName, entry.productId, selectedSupplierId).catch(err => {
              console.warn('Failed to auto-save item alias:', entry.sourceName, err);
            })
          )
        ).catch(() => {});
      }

      notify.success('تم استلام وصل الشراء وتحديث أرصدة المخزون والأسعار بنجاح!');

      // Best-effort non-blocking background image fetch for newly created OCR products with EAN barcodes
      const newBarcodeItems = items.filter(
        it => it.isNew && it.barcode && /^\d{8,14}$/.test(String(it.barcode).trim())
      );
      if (
        newBarcodeItems.length > 0 &&
        typeof ProductsAPI?.fetchTempImage === 'function' &&
        typeof ProductsAPI?.update === 'function'
      ) {
        const latestProducts = useStore.getState().products;
        for (const newIt of newBarcodeItems.slice(0, 10)) {
          const cleanBc = String(newIt.barcode).trim();
          const createdProd = latestProducts.find(p => String(p.barcode || '').trim() === cleanBc);
          if (createdProd && !createdProd.imageUrl) {
            ProductsAPI.fetchTempImage(newIt.productName, cleanBc)
              .then(imgRes => {
                const resolvedImg = imgRes?.imageUrl || imgRes?.url;
                if (resolvedImg) {
                  return ProductsAPI.update(createdProd.id, {
                    ...createdProd,
                    imageUrl: resolvedImg,
                  });
                }
              })
              .catch(() => {
                // silent background enrichment
              });
          }
        }
      }

      // اعتماد مسودة الهاتف وترقية صورها المؤرشفة فقط بعد نجاح الحفظ الفعلي
      if (appliedDraftRef.current && onDraftConsumed) {
        onDraftConsumed(
          attachmentEntityId
            ? { entityType: attachmentEntityType, entityId: String(attachmentEntityId) }
            : undefined
        );
      }

      // إشعار المكون الأب بأمر الشراء الجديد باستخدام الطلبية المستلمة مباشرة لتفادي الإغلاق المتقادم (Stale Closure)
      if (onOrderCreated) {
        const latestPo = ocrResult?.newPO ?? useStore.getState().purchaseOrders[0];
        if (latestPo) {
          onOrderCreated(latestPo);
        }
      }

      handleClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل حفظ وتغذية الفاتورة.';
      notify.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      maxWidth="max-w-5xl"
      title={
        <div className="flex items-center gap-3 text-slate-800 dark:text-white">
          <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white shadow-md shadow-emerald-200 dark:shadow-none">
            <Camera className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-black text-lg">
                مسح وصولات وفواتير الشراء بالذكاء الاصطناعي
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                OCR الذكي
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              استخراج آلي وفوري للسلع، الكميات، والأسعار مع كشف ارتفاع التكلفة وحماية هامش الربح
            </p>
          </div>
        </div>
      }
    >
      <div className="p-5 sm:p-6 space-y-6" dir="rtl">
        {/* المرحلة الأولى: اختيار أو تصوير الفاتورة */}
        {step === 'upload' && (
          <div className="space-y-6 animate-fadeIn">
            {/* مكون الكاميرا والرفع الموحد */}
            <UnifiedCameraCapture
              onCapture={async capturedDataUrl => {
                const optimized = await optimizeOcrImage(capturedDataUrl, { preset: 'invoice' });
                setPreviewImage(optimized.dataUrl);
                setPreviewImages([
                  { base64Data: optimized.base64Data, mimeType: optimized.mimeType },
                ]);
                await executeOcrScan(optimized.base64Data, optimized.mimeType);
              }}
              onCaptureMultiple={async capturedDataUrls => {
                const optimizedPages = await Promise.all(
                  capturedDataUrls.map(url => optimizeOcrImage(url, { preset: 'invoice' }))
                );
                if (optimizedPages.length === 0) return;
                setPreviewImage(optimizedPages[0]!.dataUrl);
                setPreviewImages(
                  optimizedPages.map(p => ({ base64Data: p.base64Data, mimeType: p.mimeType }))
                );
                await executeOcrScan(
                  optimizedPages[0]!.base64Data,
                  optimizedPages[0]!.mimeType,
                  optimizedPages.length > 1 ? optimizedPages : undefined
                );
              }}
              title="مسح وتصوير وصل تسليم المورد (Bon de Livraison)"
              description="وجه كاميرا الويب بوضوح نحو الوصل الورقي أو اسحب وأفلت الملف هنا"
              acceptPdf={true}
              allowMultiPage={true}
              maxPages={5}
            />

            {/* زر الوصل التجريبي للاختبار والعرض السريع */}
            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleLoadDemoInvoice}
                className="w-full sm:w-auto px-6 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-200 font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
              >
                <FileText className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <span>تجربة وصل تسليم افتراضي (Demo Bon)</span>
              </button>
            </div>

            {/* إرشادات التصوير الأمثل */}
            <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2">
              <span className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                <HelpCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                نصائح لضمان أعلى دقة قراءة بالذكاء الاصطناعي:
              </span>
              <ul className="list-disc list-inside space-y-1 pr-1 text-slate-500 dark:text-slate-400">
                <li>احرص على إضاءة جيدة وتجنب الظلال والانعكاسات على الورقة.</li>
                <li>وجّه الكاميرا بمحاذاة الفاتورة دون إمالة زاوية التصوير.</li>
                <li>تأكد من وضوح أعمدة الكميات والأسعار والإجمالي.</li>
              </ul>
            </div>
          </div>
        )}

        {/* المرحلة الثانية: شاشة مؤشر التحليل بالذكاء الاصطناعي */}
        {step === 'scanning' && (
          <div className="py-16 flex flex-col items-center justify-center gap-5 text-center animate-fadeIn">
            <div className="relative">
              <div className="w-20 h-20 rounded-full border-4 border-emerald-100 dark:border-emerald-950 border-t-emerald-600 animate-spin flex items-center justify-center" />
              <div className="absolute inset-0 flex items-center justify-center">
                <Sparkles className="w-8 h-8 text-emerald-600 dark:text-emerald-400 animate-pulse" />
              </div>
            </div>

            <div className="space-y-1.5 max-w-sm">
              <h4 className="font-black text-slate-800 dark:text-white text-lg">
                جاري فحص وتدقيق الوصل بالذكاء الاصطناعي...
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يقوم محرك Gemini بتحليل الأسطر، مطابقة السلع في المخزون، والتدقيق الرياضي لمجاميع
                الفاتورة.
              </p>
            </div>

            {previewImage &&
              (previewImage.startsWith('data:application/pdf') ? (
                <div className="mt-2 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 flex items-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                  <FileText className="w-5 h-5" />
                  <span>مستند PDF قيد التحليل...</span>
                </div>
              ) : (
                <div className="mt-2 w-32 h-20 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm opacity-60">
                  <img
                    src={previewImage}
                    alt="Invoice preview"
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
          </div>
        )}

        {/* المرحلة الثالثة: المراجعة البشرية والتدقيق (Human-in-the-Loop) */}
        {step === 'review' && (
          <div className="space-y-5 animate-fadeIn">
            {/* بطاقة رأس الفاتورة وتفاصيل المورد */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700">
              {/* اختيار المورد */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  المورد (Fournisseur)
                </label>
                <select
                  value={selectedSupplierId}
                  onChange={e => setSelectedSupplierId(e.target.value)}
                  className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500 outline-none"
                >
                  {suppliers.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.company ? `(${s.company})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* رقم الفاتورة أو الوصل */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  رقم الوصل / الفاتورة (N° BL)
                </label>
                <input
                  type="text"
                  placeholder="مثال: BL-2026-44"
                  value={invoiceNumber}
                  onChange={e => setInvoiceNumber(e.target.value)}
                  className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500 outline-none font-mono"
                />
              </div>

              {/* تاريخ الفاتورة */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                  تاريخ الوصل (Date)
                </label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={e => setInvoiceDate(e.target.value)}
                  className="w-full bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl px-3 py-2 text-sm font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500 outline-none font-mono"
                />
              </div>
            </div>

            {/* مرفقات صور الوصل المؤرشفة من الهاتف إن وُجدت */}
            {phoneDraftAttachments.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-2xl p-3 text-xs text-indigo-900 dark:text-indigo-200">
                <div className="flex items-center gap-2 font-bold">
                  <Paperclip className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>
                    صور الوصل الملتقطة من الهاتف ({phoneDraftAttachments.length}{' '}
                    {phoneDraftAttachments.length === 1 ? 'صفحة' : 'صفحات'}) — ستُربط تلقائياً
                    بالفاتورة عند الاعتماد
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {phoneDraftAttachments.map((att, idx) => (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => void handleViewPhoneAttachment(att.id)}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/50 inline-flex items-center gap-1 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>عرض صفحة {idx + 1}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* تنبيه تكرار رقم الفاتورة لنفس المورد إن وُجد */}
            {duplicateInvoiceWarning && (
              <div
                role="alert"
                className="flex items-start gap-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-3 text-xs text-rose-900 dark:text-rose-200"
              >
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="font-bold">تحذير احتمال تكرار الفاتورة:</span>
                  <p>{duplicateInvoiceWarning}</p>
                </div>
              </div>
            )}

            {/* تنبيه التدقيق الحسابي إن وُجد */}
            {docMismatchWarning && (
              <div className="flex items-start gap-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 text-xs text-amber-900 dark:text-amber-300">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="font-bold">تنبيه المراجعة المحاسبية:</span>
                  <p>{docMismatchWarning}</p>
                </div>
              </div>
            )}

            {/* شريط الإحصائيات السريعة والفلترة */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-3 rounded-2xl border border-slate-200 dark:border-slate-700">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  إجمالي البنود: {items.length}
                </span>

                <span className="px-2.5 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 font-bold border border-emerald-100 dark:border-emerald-800 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  مطابق: {stats.matchedCount}
                </span>

                {stats.fuzzyCount > 0 && (
                  <span className="px-2.5 py-1 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 font-bold border border-amber-100 dark:border-amber-800 flex items-center gap-1">
                    <HelpCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    تقريبي: {stats.fuzzyCount}
                  </span>
                )}

                {stats.newCount > 0 && (
                  <span className="px-2.5 py-1 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 font-bold border border-blue-100 dark:border-blue-800 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    جديد: {stats.newCount}
                  </span>
                )}

                {stats.priceHikesCount > 0 && (
                  <span className="px-2.5 py-1 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 font-bold border border-rose-100 dark:border-rose-800 flex items-center gap-1 animate-pulse">
                    <TrendingUp className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                    ارتفاع سعر: {stats.priceHikesCount}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFilterIssuesOnly(!filterIssuesOnly)}
                  className={`text-xs px-3 py-1.5 rounded-xl font-bold transition-all flex items-center gap-1.5 ${
                    filterIssuesOnly
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {filterIssuesOnly ? 'عرض الكل' : 'عرض التنبيهات فقط'}
                </button>

                <button
                  type="button"
                  onClick={handleAddManualItem}
                  className="text-xs px-3 py-1.5 rounded-xl font-bold bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-400 transition-colors flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة سطر
                </button>
              </div>
            </div>

            {/* جدول مراجعة البنود */}
            <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-800 shadow-sm">
              <div className="max-h-96 overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 sticky top-0 z-10">
                    <tr>
                      <th className="p-3 font-bold text-center w-12">#</th>
                      <th className="p-3 font-bold text-center w-20">الحالة</th>
                      <th className="p-3 font-bold min-w-[200px]">اسم الصنف والربط بالمخزون</th>
                      <th className="p-3 font-bold text-center w-24">الكمية</th>
                      <th className="p-3 font-bold text-center w-28">سعر الشراء</th>
                      <th className="p-3 font-bold text-center w-36">سعر البيع المقترح</th>
                      <th className="p-3 font-bold text-center w-32">تاريخ الصلاحية</th>
                      <th className="p-3 font-bold text-left w-28">الإجمالي</th>
                      <th className="p-3 font-bold text-center w-12">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700 font-medium text-slate-700 dark:text-slate-300">
                    {displayedItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="p-8 text-center text-slate-400 dark:text-slate-500"
                        >
                          لا توجد بنود تطابق شروط العرض الحالية.
                        </td>
                      </tr>
                    ) : (
                      displayedItems.map((item, idx) => (
                        <tr
                          key={item.id}
                          className={`hover:bg-slate-50/80 dark:hover:bg-slate-700/40 transition-colors ${
                            item.priceIncreased ? 'bg-rose-50/30 dark:bg-rose-950/30' : ''
                          }`}
                        >
                          {/* الرقم التسلسلي */}
                          <td className="p-3 text-center text-slate-400 dark:text-slate-500 font-mono">
                            {idx + 1}
                          </td>

                          {/* شارة الحالة */}
                          <td className="p-3 text-center">
                            {item.matchType === 'exact' || item.matchType === 'alias' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">
                                مطابق
                              </span>
                            ) : item.matchType === 'fuzzy' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                تقريبي
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300">
                                صنف جديد
                              </span>
                            )}
                          </td>

                          {/* اسم الصنف والربط بالمخزون */}
                          <td className="p-3 space-y-1.5">
                            <input
                              type="text"
                              value={item.productName}
                              onChange={e =>
                                handleUpdateItem(item.id, { productName: e.target.value })
                              }
                              placeholder="اسم المنتج في الوصل..."
                              className="w-full px-2 py-1 bg-transparent hover:bg-white dark:hover:bg-slate-700 focus:bg-white dark:focus:bg-slate-700 border border-transparent hover:border-slate-200 dark:hover:border-slate-600 focus:border-emerald-500 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 outline-none transition-all"
                            />

                            {/* قائمة ربط المنتج بالمخزون + زر تفكيك الكرتون */}
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="shrink-0 text-slate-400">الربط:</span>
                              <select
                                value={item.isNew ? 'NEW' : item.internalId || 'NEW'}
                                onChange={e => handleLinkToProduct(item.id, e.target.value)}
                                className="bg-slate-100 dark:bg-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-600 border-none rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 outline-none max-w-[200px] truncate"
                              >
                                <option value="NEW">➕ إنشاء كصنف جديد</option>
                                <optgroup label="ربط بمنتج موجود في المخزون:">
                                  {products.map(p => (
                                    <option key={p.id} value={p.id}>
                                      {p.name} ({p.barcode || 'بدون باركود'})
                                    </option>
                                  ))}
                                </optgroup>
                              </select>
                              {item.detectedPackUnits && item.detectedPackUnits >= 2 && (
                                <button
                                  type="button"
                                  data-testid="ocr-unpack-pack-btn"
                                  onClick={() => handleTogglePackUnpack(item.id)}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black border transition-colors whitespace-nowrap ${
                                    item.isPackUnpacked
                                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700 hover:bg-amber-100'
                                      : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-700 hover:bg-indigo-100'
                                  }`}
                                >
                                  {item.isPackUnpacked
                                    ? `↩ تراجع للكرتون (÷${item.detectedPackUnits})`
                                    : `📦 تفكيك ×${item.detectedPackUnits} للحبة`}
                                </button>
                              )}
                            </div>
                          </td>

                          {/* الكمية */}
                          <td className="p-3 text-center">
                            <input
                              type="number"
                              min="1"
                              value={item.qty}
                              onChange={e =>
                                handleUpdateItem(item.id, {
                                  qty: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-20 px-2 py-1 text-center font-bold font-mono bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 rounded-lg text-xs focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                          </td>

                          {/* سعر الشراء مع التنبيه */}
                          <td className="p-3 text-center space-y-1">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.buyPrice}
                              onChange={e =>
                                handleUpdateItem(item.id, {
                                  buyPrice: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className={`w-24 px-2 py-1 text-center font-bold font-mono bg-white dark:bg-slate-700 border rounded-lg text-xs outline-none ${
                                item.priceIncreased
                                  ? 'border-rose-400 text-rose-700 dark:text-rose-400 bg-rose-50/50 dark:bg-rose-950/40 focus:ring-2 focus:ring-rose-500'
                                  : 'border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500'
                              }`}
                            />
                            {item.priceIncreased && item.oldPrice !== undefined && (
                              <div className="text-[10px] text-rose-600 dark:text-rose-400 font-bold flex items-center justify-center gap-0.5">
                                <span>كان: {formatDZD(item.oldPrice)}</span>
                                <ArrowRight className="w-2.5 h-2.5 rotate-180" />
                              </div>
                            )}
                          </td>

                          {/* سعر البيع المقترح / الجديد لحماية هامش الربح */}
                          <td className="p-3 text-center space-y-1">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.customRetailPrice ?? item.suggestedRetailPrice ?? 0}
                              onChange={e =>
                                handleUpdateItem(item.id, {
                                  customRetailPrice: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              placeholder="سعر البيع"
                              className="w-24 px-2 py-1 text-center font-bold font-mono bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 rounded-lg text-xs focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                            {item.suggestedRetailPrice !== undefined &&
                              item.suggestedRetailPrice > 0 && (
                                <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">
                                  مقترح: {formatDZD(item.suggestedRetailPrice)}
                                </div>
                              )}
                          </td>

                          {/* تاريخ الصلاحية */}
                          <td className="p-3 text-center">
                            <input
                              type="date"
                              aria-label={`تاريخ الصلاحية ${item.productName}`}
                              value={item.expiryDate || ''}
                              onChange={e =>
                                handleUpdateItem(item.id, {
                                  expiryDate: e.target.value || undefined,
                                })
                              }
                              className="px-2 py-1 text-center font-mono bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 rounded-lg text-[11px] focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                          </td>

                          {/* إجمالي السطر */}
                          <td className="p-3 text-left font-mono font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                            {formatDZD(item.total)}
                            {item.isMathCorrected && (
                              <div className="text-[9px] text-teal-600 dark:text-teal-400 font-bold text-left">
                                مصحح آلياً ✓
                              </div>
                            )}
                          </td>

                          {/* حذف السطر */}
                          <td className="p-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteItem(item.id)}
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                              title="حذف هذا السطر"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* تفاصيل الخصم وضريبة TVA والطابع الجبائي */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 text-xs">
              <div>
                <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  مجموع السلع (HT)
                </span>
                <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 font-mono font-bold text-slate-700 dark:text-slate-200">
                  {formatDZD(itemsSubtotal)}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  الخصم التجاري (Remise)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  aria-label="الخصم التجاري"
                  value={discountAmount}
                  onChange={e => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-mono font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  الضريبة (TVA)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  aria-label="ضريبة TVA"
                  value={taxAmount}
                  onChange={e => setTaxAmount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-mono font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  الطابع الجبائي (Timbre)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  aria-label="الطابع الجبائي"
                  value={stampDuty}
                  onChange={e => setStampDuty(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-mono font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* شريط الإجمالي والتأكيد النهائي */}
            <div className="p-4 rounded-2xl bg-slate-900 dark:bg-slate-800/90 dark:border dark:border-slate-700 text-white flex flex-col sm:flex-row items-center justify-between gap-4 shadow-lg">
              <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-start">
                <button
                  type="button"
                  onClick={() => setStep('upload')}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-300 transition-colors flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>مسح وصل آخر</span>
                </button>

                <div className="flex flex-col">
                  <span className="text-[11px] text-slate-400 font-bold">
                    المبلغ الإجمالي للوصل:
                  </span>
                  <span className="text-xl sm:text-2xl font-black font-mono text-emerald-400">
                    {formatDZD(calculatedGrandTotal)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isSubmitting}
                  className="w-1/2 sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-300 transition-colors"
                >
                  إلغاء
                </button>

                <button
                  type="button"
                  onClick={handleConfirmAndIngest}
                  disabled={isSubmitting || items.length === 0}
                  className="w-1/2 sm:w-auto px-6 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white shadow-md shadow-emerald-900/50 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>جاري التحديث...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تأكيد واستلام الوصل وتغذية المخزون</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
