import { logger } from '../../../../shared/utils/logger';
import { notify } from '../../../../shared/notify';
import { useState, useRef } from 'react';
import { useStore, type AppState } from '../../../../store/useStore';
import {
  type OCRProduct,
  type QueueItem,
  type InvoiceMeta,
  type EnhanceMode,
  preprocessImage,
  parseInvoiceText,
} from '../utils/ocrParser';
import * as pdfjsLib from 'pdfjs-dist';
import Tesseract from 'tesseract.js';
import type { Product, ErpDocument } from '../../../../shared/types';
import type { Supplier, SupplierInvoice } from '../../../../data/procurementTypes';

import { uuid } from '../../../../lib/uuid';
import { getApiBase } from '../../../../api/client';

type GeminiProduct = {
  productName: string;
  barcode?: string;
  buyPrice: number;
  suggestedRetailPrice?: number;
  qty: number;
  isNew?: boolean;
  priceIncreased?: boolean;
  isMathCorrected?: boolean;
};

type GeminiInvoiceResponse = {
  success: boolean;
  products: GeminiProduct[];
  meta: {
    supplierName?: string;
    invoiceNumber?: string;
    date?: string;
    subtotal?: number;
    totalTTC?: number;
  };
  error?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'غير معروف';
};

export function useOCRInvoices() {
  const products = useStore((state: AppState) => state.products) as Product[];
  const suppliers = useStore((state: AppState) => state.suppliers) as Supplier[];
  const supplierInvoices = useStore(
    (state: AppState) => state.supplierInvoices
  ) as SupplierInvoice[];
  const ingestOcrInvoice = useStore((state: AppState) => state.ingestOcrInvoice);
  const draftInvoices = useStore((state: AppState) => state.draftInvoices) as ErpDocument[];
  const setDraftInvoices = useStore((state: AppState) => state.setDraftInvoices);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [ocrExtractedProducts, setOcrExtractedProducts] = useState<OCRProduct[]>([]);
  const [invoiceQueue, setInvoiceQueue] = useState<QueueItem[]>([]);
  const [detectedSupplier, setDetectedSupplier] = useState<{
    name: string;
    nif: string;
    isVerified: boolean;
  } | null>(null);
  const [filter, setFilter] = useState<'all' | 'review' | 'new' | 'hike'>('all');

  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatus, setOcrStatus] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [rawOcrText, setRawOcrText] = useState<string>('');
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [enhanceMode, setEnhanceMode] = useState<EnhanceMode>('grayscale');
  const [useGemini, setUseGemini] = useState<boolean>(true);
  const [invoiceMeta, setInvoiceMeta] = useState<InvoiceMeta>({
    invoiceNumber: '',
    invoiceDate: '',
    subtotal: 0,
    tva: 0,
    totalTTC: 0,
  });
  const [currentFile, setCurrentFile] = useState<File | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const compressImage = (file: File, maxWidth = 1600): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event: ProgressEvent<FileReader>) => {
        if (file.type === 'application/pdf') {
          resolve(event.target?.result as string);
          return;
        }
        const img = new window.Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.onerror = error => reject(error);
      };
      reader.onerror = error => reject(error);
    });
  };

  const addFileToQueue = (file: File) => {
    const imageUrl = URL.createObjectURL(file);
    const newItem: QueueItem = {
      id: `tmp_${uuid()}`,
      name: file.name,
      status: 'pending',
      file,
      imageUrl,
    };
    setInvoiceQueue((prev: QueueItem[]) => [...prev, newItem]);
  };

  const processInvoice = async (item: QueueItem, mode: EnhanceMode) => {
    if (!item.file) return;
    setIsProcessing(true);
    setSelectedFile(item.name);
    setPreviewImageUrl(item.imageUrl || null);
    setOcrProgress(0);
    setOcrStatus(useGemini ? 'جاري تجهيز الصورة للذكاء الاصطناعي...' : 'معالجة الصورة مسبقاً...');
    setOcrExtractedProducts([]);
    setDetectedSupplier(null);
    setRawOcrText('');
    setCurrentFile(item.file);
    setInvoiceMeta({ invoiceNumber: '', invoiceDate: '', subtotal: 0, tva: 0, totalTTC: 0 });
    setInvoiceQueue((prev: QueueItem[]) =>
      prev.map((q: QueueItem) => (q.id === item.id ? { ...q, status: 'processing' } : q))
    );

    try {
      if (useGemini) {
        setOcrProgress(20);
        setOcrStatus('جاري القراءة والتحليل الذكي عبر خوادم Google Gemini...');
        const base64Data = await compressImage(item.file);
        const [mimeTypeStr, base64Image = ''] = base64Data.split(';base64,');
        const mimeType = mimeTypeStr?.split(':')[1] || item.file.type || 'image/jpeg';

        const res = await fetch(`${getApiBase()}/ocr/scan-invoice`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: base64Image, mimeType }),
        });

        if (res.status === 429) throw new Error('Rate Limit');

        const data = (await res.json()) as GeminiInvoiceResponse;
        if (!data.success) throw new Error(data.error || 'فشل الذكاء الاصطناعي');

        setOcrProgress(90);

        const productsList: OCRProduct[] = data.products.map((p: GeminiProduct) => ({
          id: `tmp_${uuid()}`,
          name: p.productName,
          barcode: p.barcode || '',
          buyPrice: p.buyPrice,
          sellPrice: p.suggestedRetailPrice || Math.ceil(p.buyPrice * 1.25),
          qty: p.qty,
          unit: 'وحدة',
          status: 'new',
          category: 'عام',
          confidence: 99,
          margin: '25%',
          isSelected: true,
          isNew: p.isNew,
          priceIncreased: p.priceIncreased,
          isMathCorrected: p.isMathCorrected,
        }));

        setOcrExtractedProducts(productsList);

        if (data.meta.supplierName) {
          const match = suppliers.find(
            (s: Supplier) =>
              s.name.includes(data.meta.supplierName!) || data.meta.supplierName!.includes(s.name)
          );
          if (match)
            setDetectedSupplier({
              name: match.name,
              nif: ('nif' in match ? (match as typeof match & { nif?: string }).nif : '') || '',
              isVerified: true,
            });
        }

        setInvoiceMeta({
          invoiceNumber: data.meta.invoiceNumber || '',
          invoiceDate: data.meta.date || (new Date().toISOString().split('T')[0] as string),
          subtotal: data.meta.subtotal || 0,
          tva: 0,
          totalTTC:
            data.meta.totalTTC || productsList.reduce((acc, p) => acc + p.buyPrice * p.qty, 0),
        });

        setOcrProgress(100);
        setInvoiceQueue((prev: QueueItem[]) =>
          prev.map((q: QueueItem) => (q.id === item.id ? { ...q, status: 'done' } : q))
        );
        setOcrStatus(
          productsList.length > 0
            ? `تم استخراج ${productsList.length} منتج بنجاح بفضل Gemini ✨!`
            : 'الفاتورة فارغة أو غير مقروءة.'
        );
      } else {
        let extractedText = '';
        if (item.file.type === 'application/pdf') {
          setOcrStatus('جاري قراءة ملف الـ PDF...');
          const arrayBuffer = await item.file.arrayBuffer();
          const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
          for (let i = 1; i <= pdf.numPages; i++) {
            setOcrProgress(Math.round((i / pdf.numPages) * 100));
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            const strings = content.items.map((it: unknown) => {
              if (isRecord(it) && typeof it.str === 'string') return it.str;
              return '';
            });
            extractedText += strings.join(' ') + '\n';
          }
        } else {
          setOcrStatus(`معالجة الصورة (${mode})...`);
          const processedImage = await preprocessImage(item.file, mode);
          const result = await Tesseract.recognize(processedImage, 'ara+fra+eng', {
            logger: (m: unknown) => {
              if (
                isRecord(m) &&
                m.status === 'recognizing text' &&
                typeof m.progress === 'number'
              ) {
                setOcrProgress(50 + Math.round(m.progress * 50));
                setOcrStatus('جاري قراءة الفاتورة...');
              }
            },
          });
          extractedText = result.data.text;
        }

        setRawOcrText(extractedText);
        setOcrProgress(100);
        const parsed = parseInvoiceText(extractedText, products, suppliers);

        setOcrExtractedProducts(parsed.products);
        setDetectedSupplier(parsed.supplier);
        setInvoiceMeta(parsed.meta);
        setInvoiceQueue((prev: QueueItem[]) =>
          prev.map((q: QueueItem) => (q.id === item.id ? { ...q, status: 'done' } : q))
        );
        setOcrStatus(
          parsed.products.length > 0
            ? `تم استخراج ${parsed.products.length} منتج بنجاح!`
            : 'لم يتم اكتشاف جدول.'
        );
      }
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error);
      if (errorMessage.includes('Rate Limit')) {
        notify.info(
          'تنبيه: تم الوصول للحد المجاني لـ Gemini. سيتم تحويل النظام لمحرك Tesseract المحلي.'
        );
        setUseGemini(false);
        setInvoiceQueue((prev: QueueItem[]) =>
          prev.map((q: QueueItem) => (q.id === item.id ? { ...q, status: 'pending' } : q))
        );
      } else {
        setOcrStatus('خطأ في القراءة: ' + errorMessage);
        setInvoiceQueue((prev: QueueItem[]) =>
          prev.map((q: QueueItem) =>
            q.id === item.id ? { ...q, status: 'error', error: errorMessage } : q
          )
        );
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRescan = (mode: EnhanceMode) => {
    if (!currentFile) return;
    setEnhanceMode(mode);
    const fakeItem: QueueItem = {
      id: `rescan-tmp_${uuid()}`,
      name: selectedFile || currentFile.name,
      status: 'pending',
      file: currentFile,
      imageUrl: previewImageUrl || undefined,
    };
    processInvoice(fakeItem, mode);
  };

  const handleApproveMigration = async () => {
    const selectedProducts = ocrExtractedProducts.filter((p: OCRProduct) => p.isSelected);
    if (selectedProducts.length === 0) throw new Error('يجب تحديد منتج واحد على الأقل للترحيل!');

    setIsMigrating(true);
    const totalAmount = selectedProducts.reduce(
      (sum: number, p: OCRProduct) => sum + p.buyPrice * (p.convertedQty || p.qty),
      0
    );
    const matchedSup = detectedSupplier
      ? suppliers.find((s: Supplier) => s.name === detectedSupplier.name)
      : null;
    const sId = matchedSup?.id || suppliers[0]?.id || '';

    if (!sId || sId === '') {
      setIsMigrating(false);
      throw new Error('يجب تسجيل مورد واحد على الأقل قبل حفظ الفواتير');
    }

    if (invoiceMeta.invoiceNumber) {
      const isDuplicate = supplierInvoices.some(
        (inv: SupplierInvoice) =>
          inv.supplierId === sId && inv.invoiceNumber === invoiceMeta.invoiceNumber
      );
      if (isDuplicate) {
        const confirmProceed = window.confirm(
          `الفاتورة (${invoiceMeta.invoiceNumber}) مسجلة مسبقاً. متأكد من تكرارها؟`
        );
        if (!confirmProceed) {
          setIsMigrating(false);
          return false;
        }
      }
    }

    ingestOcrInvoice(selectedProducts, sId, totalAmount, invoiceMeta.invoiceNumber).catch(
      (err: unknown) => logger.error('Migration error:', err)
    );
    setIsMigrating(false);
    setOcrExtractedProducts([]);
    setSelectedFile(null);
    setPreviewImageUrl(null);
    setRawOcrText('');
    setCurrentFile(null);
    return true;
  };

  const handleSaveDraft = async () => {
    const draftId = `DRAFT-tmp_${uuid()}`;
    const matchedSup = detectedSupplier
      ? suppliers.find((s: Supplier) => s.name === detectedSupplier.name)
      : null;
    const sId = matchedSup?.id || suppliers[0]?.id || '';

    if (!sId || sId === '') {
      throw new Error('يجب تسجيل مورد واحد على الأقل لحفظ المسودة');
    }

    const draftDate = new Date().toISOString().split('T')[0] ?? new Date().toISOString();
    const draftTotal = ocrExtractedProducts.reduce(
      (sum: number, p: OCRProduct) => sum + p.buyPrice * (p.convertedQty || p.qty),
      0
    );

    const newDraft: ErpDocument = {
      id: draftId,
      type: 'draft',
      date: draftDate,
      supplierId: sId,
      amount: draftTotal,
      total: draftTotal,
      details: {
        products: ocrExtractedProducts,
        rawText: rawOcrText,
        totalAmount: draftTotal,
      } as Record<string, unknown>,
    };
    await setDraftInvoices([newDraft, ...draftInvoices]);
    setOcrExtractedProducts([]);
    setRawOcrText('');
    setCurrentFile(null);
  };

  return {
    state: {
      selectedFile,
      ocrExtractedProducts,
      invoiceQueue,
      detectedSupplier,
      filter,
      ocrProgress,
      ocrStatus,
      isProcessing,
      rawOcrText,
      previewImageUrl,
      enhanceMode,
      useGemini,
      invoiceMeta,
      currentFile,
      isMigrating,
      fileInputRef,
      products,
      suppliers,
      draftInvoices,
    },
    setters: {
      setOcrExtractedProducts,
      setInvoiceQueue,
      setDetectedSupplier,
      setFilter,
      setRawOcrText,
      setPreviewImageUrl,
      setEnhanceMode,
      setUseGemini,
      setInvoiceMeta,
      setSelectedFile,
    },
    actions: {
      addFileToQueue,
      processInvoice,
      handleRescan,
      handleApproveMigration,
      handleSaveDraft,
    },
  };
}
