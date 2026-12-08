import React, { useState, useRef, useMemo } from 'react';
import {
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  WifiOff,
  X,
  Users,
  Package,
  Download,
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from '@e965/xlsx';
import { parseCSV } from '../../../shared/utils/csvParser';
import { apiFetch, ProductsAPI, CustomersAPI, SystemAPI } from '../../../api/client';
import { isTransientNetworkError } from '../../../shared/utils/offlineMutation';
import { useStore } from '../../../store/useStore';
import {
  DEFAULT_CUSTOMER_CREDIT_LIMIT,
  DEFAULT_PRODUCT_MIN_STOCK,
  formatImportUnitLabel,
  isFractionalImportUnit,
  normalizeImportSalePriceDinars,
  normalizeImportUnitType,
  parseImportBooleanFlag,
} from '../utils/importPreviewHelpers';
import {
  buildImportErrorsCsv,
  computeFileSha256Hex,
  normalizeServerImportErrors,
  toImportReportErrorEntry,
  type ImportReportErrorEntry,
  type StructuredImportErrorDetail,
} from '../utils/importErrorReport';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const IMPORT_CHUNK_SIZE = 500;

interface ImportProgressState {
  currentChunk: number;
  totalChunks: number;
  processedRows: number;
  totalRows: number;
}

function createImportBatchId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `IMP-${crypto.randomUUID()}`;
  }
  return `IMP-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function chunkItems<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

interface PreviewRow {
  row: number;
  name: string;
  barcode: string;
  price: number;
  category?: string;
  cost?: number;
  stock?: number;
  warehouseStock?: number;
  unitType?: string;
  isScale?: boolean;
  minStock?: number;
  phone?: string;
  address?: string;
  debt?: number;
  creditLimit?: number;
  status: string;
  error?: string;
}

interface EvaluatedPreviewRow extends PreviewRow {
  effectivePrice: number;
}

function parseLocalizedNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const s = String(raw ?? '')
    .trim()
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    // Whichever separator appears last is decimal; the other is thousands separator
    if (lastComma > lastDot) {
      return Number(s.replace(/\./g, '').replace(',', '.'));
    }
    return Number(s.replace(/,/g, ''));
  }
  if (lastComma !== -1) {
    return Number(s.replace(',', '.'));
  }
  return Number(s);
}

export default function ImportCenterSettings() {
  const currentUser = useStore(state => state.currentUser);
  const existingProducts = useStore(state => state.products);
  const existingCustomers = useStore(state => state.customers);
  const settingsRoundTo5 = useStore(state => state.settings?.importRoundTo5);
  const saveSettings = useStore(state => state.saveSettings);
  const isAdmin = (currentUser?.role?.name || '').toLowerCase() === 'admin';
  const [activeTab, setActiveTab] = useState<'products' | 'customers'>('products');
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState<string>('');
  const [backupBeforeImport, setBackupBeforeImport] = useState<boolean>(true);
  const [roundTo5Override, setRoundTo5Override] = useState<boolean | null>(null);
  const roundTo5 =
    roundTo5Override ?? (typeof settingsRoundTo5 === 'boolean' ? settingsRoundTo5 : true);
  const [previewData, setPreviewData] = useState<PreviewRow[]>([]);
  const [importBatchId, setImportBatchId] = useState<string>('');
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [reportErrorEntries, setReportErrorEntries] = useState<ImportReportErrorEntry[]>([]);
  const [offlineErrorMessage, setOfflineErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileSha256Ref = useRef<{ file: File; sha256: string | null } | null>(null);
  const isSubmittingRef = useRef(false);

  const evaluatedPreviewData = useMemo<EvaluatedPreviewRow[]>(() => {
    return previewData.map(row => {
      if (activeTab !== 'products') {
        return { ...row, effectivePrice: row.price };
      }
      const effectivePrice =
        Number.isFinite(row.price) && row.price > 0
          ? roundTo5
            ? normalizeImportSalePriceDinars(row.price)
            : row.price
          : 0;
      if (row.status === 'valid' && row.cost !== undefined && effectivePrice < row.cost) {
        return {
          ...row,
          effectivePrice,
          status: 'error',
          error: 'سعر البيع أقل من سعر التكلفة',
        };
      }
      return {
        ...row,
        effectivePrice,
      };
    });
  }, [activeTab, previewData, roundTo5]);

  const validEvaluatedRows = useMemo(
    () => evaluatedPreviewData.filter(d => d.status === 'valid'),
    [evaluatedPreviewData]
  );

  const invalidEvaluatedRows = useMemo(
    () => evaluatedPreviewData.filter(d => d.status === 'error'),
    [evaluatedPreviewData]
  );

  const previewWarnings = useMemo(() => {
    if (activeTab === 'products') {
      let zeroCostPositiveStockCount = 0;
      let roundedPriceCount = 0;
      for (const r of validEvaluatedRows) {
        const effectiveCost = r.cost ?? 0;
        const totalStock = (r.stock ?? 0) + (r.warehouseStock ?? 0);
        if (totalStock > 0 && effectiveCost <= 0) {
          zeroCostPositiveStockCount++;
        }
        if (roundTo5 && r.effectivePrice !== r.price) {
          roundedPriceCount++;
        }
      }
      return {
        zeroCostPositiveStockCount,
        roundedPriceCount,
        defaultCreditCount: 0,
      };
    }

    let defaultCreditCount = 0;
    for (const r of validEvaluatedRows) {
      if (r.creditLimit === undefined) {
        defaultCreditCount++;
      }
    }
    return {
      zeroCostPositiveStockCount: 0,
      roundedPriceCount: 0,
      defaultCreditCount,
    };
  }, [activeTab, roundTo5, validEvaluatedRows]);

  const existingBarcodeSet = useMemo(
    () => new Set(existingProducts.map(p => (p.barcode || '').trim()).filter(Boolean)),
    [existingProducts]
  );

  const existingPhoneSet = useMemo(
    () =>
      new Set(
        (existingCustomers || [])
          .filter(c => (c as { status?: string }).status !== 'archived')
          .map(c => (c.phone || '').trim())
          .filter(Boolean)
      ),
    [existingCustomers]
  );

  const parseRawRows = (parsed: Record<string, string>[]): PreviewRow[] => {
    const seenBarcodes = new Set<string>();
    const seenPhones = new Set<string>();

    return parsed.map((row, idx) => {
      if (activeTab === 'products') {
        const name = (row['name'] || row['اسم'] || row['الاسم'] || '').trim();
        const barcode = (row['barcode'] || row['باركود'] || row['الباركود'] || '').trim();
        const price = parseLocalizedNumber(
          row['price'] || row['سعر'] || row['السعر'] || row['سعر البيع'] || '0'
        );
        const category = (
          row['category'] ||
          row['التصنيف'] ||
          row['تصنيف'] ||
          row['الفئة'] ||
          ''
        ).trim();
        const rawCost = row['cost'] ?? row['التكلفة'] ?? row['سعر الشراء'] ?? row['الشراء'];
        const cost =
          rawCost !== undefined && String(rawCost).trim() !== ''
            ? parseLocalizedNumber(rawCost)
            : undefined;
        const rawStock =
          row['stock'] ?? row['الكمية'] ?? row['المخزون'] ?? row['مخزون المحل'] ?? row['المحل'];
        const stock =
          rawStock !== undefined && String(rawStock).trim() !== ''
            ? parseLocalizedNumber(rawStock)
            : undefined;
        const rawWarehouseStock =
          row['warehousestock'] ??
          row['مخزون المستودع'] ??
          row['المستودع'] ??
          row['المخزن'] ??
          row['الكمية بالمستودع'];
        const warehouseStock =
          rawWarehouseStock !== undefined && String(rawWarehouseStock).trim() !== ''
            ? parseLocalizedNumber(rawWarehouseStock)
            : undefined;
        const unitType = normalizeImportUnitType(
          row['unittype'] ?? row['unit'] ?? row['الوحدة'] ?? row['نوع الوحدة']
        );
        const isScale = parseImportBooleanFlag(
          row['isscale'] ??
            row['scale'] ??
            row['ميزان'] ??
            row['بالوزن'] ??
            row['قابل للتجزئة'] ??
            row['منتج ميزان']
        );
        const rawMinStock = row['minstock'] ?? row['الحد الأدنى'] ?? row['حد التنبيه'];
        const minStock =
          rawMinStock !== undefined && String(rawMinStock).trim() !== ''
            ? parseLocalizedNumber(rawMinStock)
            : undefined;

        const hasValidCost = cost === undefined || (Number.isFinite(cost) && cost >= 0);
        const hasValidStock = stock === undefined || (Number.isFinite(stock) && stock >= 0);
        const hasValidWarehouseStock =
          warehouseStock === undefined || (Number.isFinite(warehouseStock) && warehouseStock >= 0);
        const hasValidMinStock =
          minStock === undefined ||
          (Number.isFinite(minStock) && minStock >= 0 && Number.isInteger(minStock));
        const allowsFraction = isFractionalImportUnit(unitType, isScale);
        const effectiveShopStock = stock ?? 0;
        const effectiveWarehouseStock = warehouseStock ?? 0;
        const fractionalViolation =
          !allowsFraction &&
          hasValidStock &&
          hasValidWarehouseStock &&
          (!Number.isInteger(effectiveShopStock) || !Number.isInteger(effectiveWarehouseStock));

        let isValid =
          name.length > 0 &&
          barcode.length > 0 &&
          Number.isFinite(price) &&
          price > 0 &&
          hasValidCost &&
          hasValidStock &&
          hasValidWarehouseStock &&
          hasValidMinStock &&
          !fractionalViolation;

        let error: string | undefined = undefined;
        if (!name.length) {
          error = 'اسم المنتج مفقود';
        } else if (!barcode.length) {
          error = 'الباركود مفقود';
        } else if (seenBarcodes.has(barcode)) {
          isValid = false;
          error = 'الباركود مكرر داخل نفس الملف';
        } else if (existingBarcodeSet.has(barcode)) {
          isValid = false;
          error = 'الباركود موجود مسبقاً في المتجر';
        } else if (!Number.isFinite(price) || price <= 0) {
          error = 'السعر غير صالح';
        } else if (
          !hasValidCost ||
          !hasValidStock ||
          !hasValidWarehouseStock ||
          !hasValidMinStock
        ) {
          error = 'التكلفة أو المخزون غير صالحين';
        } else if (fractionalViolation) {
          error = 'كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً';
        }

        if (barcode.length > 0) {
          seenBarcodes.add(barcode);
        }

        return {
          row: idx + 2,
          name,
          barcode,
          price: Number.isFinite(price) ? price : 0,
          ...(category ? { category } : {}),
          ...(cost !== undefined && Number.isFinite(cost) ? { cost } : {}),
          ...(stock !== undefined && Number.isFinite(stock) ? { stock } : {}),
          ...(warehouseStock !== undefined && Number.isFinite(warehouseStock)
            ? { warehouseStock }
            : {}),
          ...(unitType ? { unitType } : {}),
          ...(isScale !== undefined ? { isScale } : {}),
          ...(minStock !== undefined && Number.isFinite(minStock) ? { minStock } : {}),
          status: isValid ? 'valid' : 'error',
          error,
        };
      } else {
        const name = (row['name'] || row['اسم'] || row['الاسم'] || '').trim();
        const phone = (row['phone'] || row['هاتف'] || row['رقم الهاتف'] || '').trim();
        const address = (row['address'] || row['عنوان'] || row['العنوان'] || '').trim();
        const rawDebt =
          row['debt'] ??
          row['دين'] ??
          row['الدين'] ??
          row['الدين الافتتاحي'] ??
          row['الرصيد'] ??
          row['الرصيد الافتتاحي'];
        const debt =
          rawDebt !== undefined && String(rawDebt).trim() !== ''
            ? parseLocalizedNumber(rawDebt)
            : undefined;
        const rawCredit =
          row['creditlimit'] ?? row['سقف الائتمان'] ?? row['حد الائتمان'] ?? row['الحد الائتماني'];
        const creditLimit =
          rawCredit !== undefined && String(rawCredit).trim() !== ''
            ? parseLocalizedNumber(rawCredit)
            : undefined;

        const hasValidDebt = debt === undefined || (Number.isFinite(debt) && debt >= 0);
        const hasValidCredit =
          creditLimit === undefined || (Number.isFinite(creditLimit) && creditLimit >= 0);

        let isValid = name.length > 0 && hasValidDebt && hasValidCredit;
        let error: string | undefined = undefined;

        if (!name.length) {
          error = 'الاسم مفقود';
        } else if (!hasValidDebt || !hasValidCredit) {
          error = 'قيمة الدين أو سقف الائتمان غير صالحة';
        } else if (phone && seenPhones.has(phone)) {
          isValid = false;
          error = 'رقم الهاتف مكرر داخل نفس الملف';
        } else if (phone && existingPhoneSet.has(phone)) {
          isValid = false;
          error = 'رقم الهاتف مسجل مسبقاً لدى زبون حالي';
        }

        if (phone) {
          seenPhones.add(phone);
        }

        return {
          row: idx + 2,
          name,
          barcode: phone,
          price: 0,
          phone,
          address,
          ...(debt !== undefined && Number.isFinite(debt) ? { debt } : {}),
          ...(creditLimit !== undefined && Number.isFinite(creditLimit) ? { creditLimit } : {}),
          status: isValid ? 'valid' : 'error',
          error,
        };
      }
    });
  };

  const processFile = async (selected: File) => {
    const isExcel =
      selected.name.toLowerCase().endsWith('.xlsx') || selected.name.toLowerCase().endsWith('.xls');
    const isCsv = selected.name.toLowerCase().endsWith('.csv');

    if (!isExcel && !isCsv) {
      toast.error('الرجاء اختيار ملف Excel (.xlsx, .xls) أو CSV صالح');
      return;
    }
    if (selected.size > MAX_FILE_SIZE_BYTES) {
      toast.error('حجم الملف يتجاوز الحد الأقصى المسموح به (10MB)');
      return;
    }

    setImportErrors([]);
    setReportErrorEntries([]);
    setOfflineErrorMessage(null);
    setImportBatchId(createImportBatchId());
    setImportProgress(null);
    setFile(selected);
    fileSha256Ref.current = { file: selected, sha256: null };
    void computeFileSha256Hex(selected).then(hex => {
      if (fileSha256Ref.current?.file === selected) {
        fileSha256Ref.current.sha256 = hex;
      }
    });
    setIsProcessing(true);

    try {
      if (isExcel) {
        const buffer = await selected.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          toast.error('ملف Excel فارغ ولا يحتوي على أي صفحة بيانات');
          setIsProcessing(false);
          return;
        }
        const worksheet = workbook.Sheets[firstSheetName];
        if (!worksheet) {
          toast.error('صفحة البيانات في ملف Excel غير صالحة أو فارغة');
          setIsProcessing(false);
          return;
        }
        const formattedJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
          defval: '',
          raw: false,
        });
        const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
          defval: '',
          raw: true,
        });

        const TEXT_PRESERVED_KEYS = new Set([
          'barcode',
          'باركود',
          'الباركود',
          'phone',
          'هاتف',
          'رقم الهاتف',
          'name',
          'اسم',
          'الاسم',
          'address',
          'عنوان',
          'العنوان',
          'category',
          'التصنيف',
          'تصنيف',
          'الفئة',
          'unit',
          'unittype',
          'الوحدة',
          'نوع الوحدة',
          'scale',
          'isscale',
          'ميزان',
          'بالوزن',
          'قابل للتجزئة',
          'منتج ميزان',
        ]);

        const normalizedRows = formattedJson.map((fmtRow, rowIdx) => {
          const cleanObj: Record<string, string> = {};
          const rawRow = rawJson[rowIdx] || {};
          for (const [k, fmtVal] of Object.entries(fmtRow)) {
            const keyLower = k.trim().toLowerCase();
            const rawVal = rawRow[k];
            if (TEXT_PRESERVED_KEYS.has(keyLower)) {
              const fmtStr = String(fmtVal ?? '').trim();
              // Guard against scientific notation fallback if Excel cell was formatted as General number >11 digits
              if (
                typeof rawVal === 'number' &&
                Number.isSafeInteger(rawVal) &&
                /e\+/i.test(fmtStr)
              ) {
                cleanObj[keyLower] = String(rawVal);
              } else {
                cleanObj[keyLower] = fmtStr;
              }
            } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
              cleanObj[keyLower] = String(rawVal);
            } else {
              cleanObj[keyLower] = String(fmtVal ?? rawVal ?? '').trim();
            }
          }
          return cleanObj;
        });

        const mapped = parseRawRows(normalizedRows);
        setPreviewData(mapped);
      } else {
        const reader = new FileReader();
        reader.onload = event => {
          try {
            const text = event.target?.result as string;
            const parsed = parseCSV(text);
            const mapped = parseRawRows(parsed);
            setPreviewData(mapped);
          } catch {
            toast.error('حدث خطأ أثناء قراءة ملف CSV');
          } finally {
            setIsProcessing(false);
          }
        };
        reader.onerror = () => {
          toast.error('تعذر قراءة الملف');
          setIsProcessing(false);
        };
        reader.readAsText(selected, 'UTF-8');
        return;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة الملف';
      toast.error(`حدث خطأ أثناء قراءة الملف: ${msg}`);
    } finally {
      if (!isCsv) {
        setIsProcessing(false);
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const selected = e.target.files[0];
      if (selected) processFile(selected);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const selected = e.dataTransfer.files[0];
      if (selected) processFile(selected);
    }
  };

  const handleCancel = () => {
    setFile(null);
    fileSha256Ref.current = null;
    setPreviewData([]);
    setImportBatchId('');
    setImportProgress(null);
    setOfflineErrorMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const refreshStoreAfterImport = async () => {
    if (activeTab === 'products') {
      try {
        const prodRes = await ProductsAPI.getAll();
        if (Array.isArray(prodRes)) {
          const { reconcileProducts } = await import('../../../db/reconcile');
          const { parseProduct } = await import('../../../shared/utils/parseProduct');
          const reconciled = await reconcileProducts(prodRes);
          if (reconciled.success) {
            await useStore
              .getState()
              .setProducts(reconciled.items ?? prodRes.map(parseProduct), { persist: false });
          }
        }
      } catch {
        // best-effort reload
      }
      return;
    }

    try {
      const custRes = await CustomersAPI.getAll();
      if (Array.isArray(custRes)) {
        const { reconcileCustomers } = await import('../../../db/reconcile');
        const { parseCustomer } = await import('../../../shared/utils/parseProduct');
        const reconciled = await reconcileCustomers(custRes);
        if (reconciled.success) {
          await useStore
            .getState()
            .setCustomers(reconciled.items ?? custRes.map(parseCustomer), { persist: false });
        }
      }
    } catch {
      // best-effort reload
    }
  };

  const handleConfirmImport = async () => {
    if (isSubmittingRef.current || isProcessing) return;
    const validRows = validEvaluatedRows;
    if (validRows.length === 0) {
      toast.error('لا توجد بيانات صالحة للاستيراد');
      return;
    }

    const batchId = importBatchId || createImportBatchId();
    if (!importBatchId) {
      setImportBatchId(batchId);
    }

    isSubmittingRef.current = true;
    setIsProcessing(true);
    setProcessingLabel('');
    setImportErrors([]);
    setReportErrorEntries([]);
    setOfflineErrorMessage(null);

    let totalImported = 0;
    let totalSkipped = 0;
    let totalZeroCost = 0;
    let allDuplicate = true;
    const serverErrors: string[] = [];
    const serverErrorEntries: ImportReportErrorEntry[] = [];
    const chunks = chunkItems(validRows, IMPORT_CHUNK_SIZE);
    const submittedRowsByNumber = new Map<number, ImportReportErrorEntry>(
      validRows.map(r => [r.row, toImportReportErrorEntry(r, activeTab, 'server')])
    );

    try {
      if (isAdmin && backupBeforeImport) {
        setProcessingLabel('جاري إنشاء نسخة احتياطية ذرية قبل الاستيراد...');
        try {
          await SystemAPI.createBackup();
        } catch (backupErr: unknown) {
          if (isTransientNetworkError(backupErr)) {
            const offlineBackupMsg =
              'تعذّر الاتصال بالخادم (لا يوجد اتصال بالشبكة) أثناء إنشاء النسخة الاحتياطية. مركز الاستيراد الجماعي يعمل بالاتصال المباشر ولا يُحفظ في الطابور المحلي (Outbox).';
            setOfflineErrorMessage(offlineBackupMsg);
            toast.error(offlineBackupMsg);
            return;
          }
          const backupMsg = backupErr instanceof Error ? backupErr.message : 'تعذر إنشاء النسخة';
          toast.error(
            `فشل إنشاء النسخة الاحتياطية الاستباقية: ${backupMsg}. تم إيقاف الاستيراد حفاظاً على البيانات.`
          );
          return;
        } finally {
          setProcessingLabel('');
        }
      }

      const resolvedSha256 =
        file && fileSha256Ref.current?.file === file ? fileSha256Ref.current.sha256 : null;
      const importMeta = file
        ? {
            fileName: file.name,
            ...(resolvedSha256 ? { fileSha256: resolvedSha256 } : {}),
            totalRows: validRows.length,
          }
        : undefined;

      const endpoint = activeTab === 'products' ? '/api/import/products' : '/api/import/customers';
      const payloadKey = activeTab === 'products' ? 'products' : 'customers';
      let processedRows = 0;

      for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
        const chunk = chunks[chunkIndex]!;
        setImportProgress({
          currentChunk: chunkIndex + 1,
          totalChunks: chunks.length,
          processedRows,
          totalRows: validRows.length,
        });

        const payloadRows =
          activeTab === 'products'
            ? chunk.map(r => ({
                row: r.row,
                name: r.name,
                barcode: r.barcode,
                price: r.price,
                ...(r.category ? { category: r.category } : {}),
                ...(r.cost !== undefined ? { cost: r.cost } : {}),
                ...(r.stock !== undefined ? { stock: r.stock } : {}),
                ...(r.warehouseStock !== undefined ? { warehouseStock: r.warehouseStock } : {}),
                ...(r.unitType ? { unitType: r.unitType } : {}),
                ...(r.isScale !== undefined ? { isScale: r.isScale } : {}),
                ...(r.minStock !== undefined ? { minStock: r.minStock } : {}),
              }))
            : chunk.map(r => ({
                row: r.row,
                name: r.name,
                phone: r.phone || '',
                ...(r.address ? { address: r.address } : {}),
                ...(r.debt !== undefined ? { debt: r.debt } : {}),
                ...(r.creditLimit !== undefined ? { creditLimit: r.creditLimit } : {}),
              }));

        const payloadBody =
          activeTab === 'products'
            ? {
                [payloadKey]: payloadRows,
                roundTo5,
                importBatchId: batchId,
                ...(importMeta ? { importMeta } : {}),
              }
            : {
                [payloadKey]: payloadRows,
                importBatchId: batchId,
                ...(importMeta ? { importMeta } : {}),
              };

        try {
          const data = await apiFetch<{
            imported?: number;
            previousImported?: number;
            duplicate?: boolean;
            skipped?: number;
            zeroCostCount?: number;
            errors?: unknown[];
            errorDetails?: StructuredImportErrorDetail[];
          }>(endpoint, {
            method: 'POST',
            timeoutMs: 30000,
            headers: {
              'Idempotency-Key': `${batchId}:chunk:${chunkIndex}`,
            },
            body: JSON.stringify(payloadBody),
          });

          if (!data.duplicate) {
            allDuplicate = false;
          }
          const chunkImported = data.duplicate
            ? Number(data.previousImported ?? data.imported ?? 0)
            : Number(data.imported ?? 0);
          totalImported += chunkImported;
          totalSkipped += Number(data.skipped ?? 0);
          totalZeroCost += Number(data.zeroCostCount ?? 0);
          if (Array.isArray(data.errors) && data.errors.length > 0) {
            serverErrors.push(...data.errors.map(e => String(e)));
          }
          const normalizedChunkErrors = normalizeServerImportErrors(
            activeTab,
            data.errorDetails,
            data.errors,
            submittedRowsByNumber
          );
          if (normalizedChunkErrors.length > 0) {
            serverErrorEntries.push(...normalizedChunkErrors);
          }
          processedRows += chunk.length;
        } catch (chunkErr: unknown) {
          if (chunkIndex > 0) {
            await refreshStoreAfterImport();
          }
          const offlineHit = isTransientNetworkError(chunkErr);
          const msg =
            chunkErr instanceof Error ? chunkErr.message : 'فشل الاستيراد، يرجى المحاولة لاحقاً';
          if (offlineHit) {
            const offlineMsg =
              chunkIndex > 0
                ? `تعذّر الاتصال بالخادم (لا يوجد اتصال بالشبكة) عند الدفعة ${chunkIndex + 1} من ${chunks.length}. مركز الاستيراد الجماعي يعمل بالاتصال المباشر ولا يمر عبر الطابور المحلي (Outbox) — استعد الاتصال ثم اضغط «تأكيد الاستيراد» لاستئناف الدفعات المتبقية دون تكرار.`
                : 'تعذّر الاتصال بالخادم (لا يوجد اتصال بالشبكة). مركز الاستيراد الجماعي يتطلب اتصالاً مباشراً بالخادم ولا يعمل عبر الطابور المحلي (Outbox) — تأكد من الشبكة ثم أعد المحاولة.';
            setOfflineErrorMessage(offlineMsg);
            if (serverErrors.length > 0) {
              setImportErrors(serverErrors);
              setReportErrorEntries(serverErrorEntries);
            }
            toast.error(offlineMsg);
            return;
          }
          if (chunkIndex > 0) {
            if (serverErrors.length > 0) {
              setImportErrors(serverErrors);
              setReportErrorEntries(serverErrorEntries);
            }
            toast.error(
              `توقف الاستيراد عند الدفعة ${chunkIndex + 1} من ${chunks.length}: ${msg}. يمكنك إعادة الضغط لاستكمال الدفعات المتبقية دون تكرار.`
            );
            return;
          }
          throw chunkErr;
        }
      }

      if (allDuplicate) {
        toast.success(`تم تنفيذ هذه الدفعة مسبقاً دون تكرار (${totalImported} سجل محفوظ)`);
      } else {
        toast.success(`تم استيراد ${totalImported} بنجاح! تم تخطي ${totalSkipped}`);
      }
      if (activeTab === 'products' && totalZeroCost > 0) {
        toast(`⚠️ تنبيه: ${totalZeroCost} منتجات مستوردة بمخزون وتكلفة 0 د.ج`, {
          icon: '⚠️',
        });
      }

      await refreshStoreAfterImport();

      handleCancel();
      if (serverErrors.length > 0) {
        setImportErrors(serverErrors);
        setReportErrorEntries(serverErrorEntries);
        toast.error(`يوجد ${serverErrors.length} صفوف تعذر استيرادها، راجع تفاصيل الأخطاء أدناه`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل الاستيراد، يرجى المحاولة لاحقاً';
      toast.error(msg);
    } finally {
      isSubmittingRef.current = false;
      setIsProcessing(false);
      setProcessingLabel('');
      setImportProgress(null);
    }
  };

  const triggerCsvDownload = (csvContent: string, filename: string) => {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadErrorsCsv = (entries: ImportReportErrorEntry[], filenameSuffix: string) => {
    if (entries.length === 0) return;
    const csvContent = buildImportErrorsCsv(activeTab, entries);
    const filename = `superpos_${activeTab}_errors_${filenameSuffix}.csv`;
    triggerCsvDownload(csvContent, filename);
    toast.success(`تم تنزيل تقرير الأخطاء (${entries.length} صف)`);
  };

  const downloadTemplate = (type: 'products' | 'customers') => {
    const isProducts = type === 'products';
    const csvContent = isProducts
      ? '\uFEFFاسم,باركود,سعر,التكلفة,المخزون,مخزون المستودع,التصنيف,نوع الوحدة,ميزان\n' +
        'حليب كانديا 1 لتر,6130001001,150,130,50,20,ألبان وأجبان,قطعة,لا\n' +
        'زيت إيليو 5 لتر,6130001002,650,600,30,10,مواد غذائية,قطعة,لا\n' +
        'لحم غنم طازج,6130001003,1850,1650,12.5,0,لحوم,كيلو,نعم\n'
      : '\uFEFFالاسم,رقم الهاتف,العنوان,الدين الافتتاحي,سقف الائتمان\n' +
        'محمد بن علي,0550123456,حي 5 جويلية باب الزوار,0,20000\n' +
        'أحمد قاسمي,0661987654,شارع ديدوش مراد الجزائر,15000,30000\n' +
        'مؤسسة النور,0770334455,المنطقة الصناعية الرويبة,0,50000\n';

    const filename = isProducts
      ? 'superpos_products_template.csv'
      : 'superpos_customers_template.csv';
    triggerCsvDownload(csvContent, filename);
    toast.success(`تم تنزيل نموذج ${isProducts ? 'المنتجات' : 'الزبائن'} بنجاح`);
  };

  return (
    <div
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6"
      dir="rtl"
    >
      <div className="mb-6 border-b border-slate-100 dark:border-slate-800 pb-4">
        <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-2">
          مركز الاستيراد
        </h2>
        <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
          قم باستيراد المنتجات والزبائن دفعة واحدة عبر ملفات Excel (.xlsx / .xls) أو ملفات CSV.
        </p>
      </div>

      <div className="flex gap-4 mb-4">
        <button
          type="button"
          onClick={() => {
            setActiveTab('products');
            setImportErrors([]);
            setReportErrorEntries([]);
            handleCancel();
          }}
          className={`flex-1 flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors ${
            activeTab === 'products'
              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Package
            className={`w-8 h-8 mb-2 ${activeTab === 'products' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
          />
          <span className="font-bold">استيراد المنتجات</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('customers');
            setImportErrors([]);
            setReportErrorEntries([]);
            handleCancel();
          }}
          className={`flex-1 flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors ${
            activeTab === 'customers'
              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Users
            className={`w-8 h-8 mb-2 ${activeTab === 'customers' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
          />
          <span className="font-bold">استيراد الزبائن</span>
        </button>
      </div>

      {/* CSV Sample Template Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 mb-6">
        <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
          <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            تجهيز البيانات: حمل ملف النموذج بصيغة CSV متوافق مع Excel والأحرف العربية (UTF-8).
          </span>
        </div>
        <button
          type="button"
          data-testid={`download-${activeTab}-template-btn`}
          onClick={() => downloadTemplate(activeTab)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors shadow-sm shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          تحميل نموذج CSV {activeTab === 'products' ? 'المنتجات' : 'الزبائن'}
        </button>
      </div>

      {!file ? (
        <div
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-10 flex flex-col items-center justify-center text-center bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          onClick={() => fileInputRef.current?.click()}
        >
          <div className="w-16 h-16 bg-white dark:bg-slate-900 rounded-full flex items-center justify-center shadow-sm mb-4">
            <UploadCloud className="w-8 h-8 text-indigo-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-1">
            اسحب وأفلت ملف Excel أو CSV هنا
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            أو انقر لاختيار ملف (.xlsx, .xls, .csv) من جهازك. الحد الأقصى لحجم الملف هو 10MB.
          </p>
          <button
            type="button"
            className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-colors"
          >
            استعراض الملفات
          </button>
          <input
            type="file"
            accept=".csv, .xlsx, .xls"
            className="hidden"
            ref={fileInputRef}
            onChange={handleFileChange}
          />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center justify-between p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl">
            <div className="flex items-center gap-3">
              <FileSpreadsheet className="w-8 h-8 text-emerald-500" />
              <div>
                <p className="font-bold text-slate-800 dark:text-slate-100">{file.name}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {(file.size / 1024).toFixed(2)} KB
                </p>
              </div>
            </div>
            <button
              onClick={handleCancel}
              disabled={isProcessing}
              className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors disabled:opacity-40"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {isProcessing ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400">
              <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin mb-4" />
              <p className="font-medium text-sm">
                {processingLabel
                  ? processingLabel
                  : importProgress
                    ? `جاري استيراد الدفعة ${importProgress.currentChunk} من ${importProgress.totalChunks} (${importProgress.processedRows} / ${importProgress.totalRows} صف)...`
                    : 'جاري قراءة الملف وتحليل البيانات...'}
              </p>
              {importProgress && importProgress.totalRows > 0 && (
                <div className="w-full max-w-md mt-3">
                  <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-200"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (importProgress.currentChunk / importProgress.totalChunks) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {activeTab === 'products' && (
                <div className="flex items-center gap-2.5 p-3.5 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-800 rounded-xl">
                  <input
                    id="roundTo5Checkbox"
                    type="checkbox"
                    checked={roundTo5}
                    onChange={e => {
                      const nextVal = e.target.checked;
                      setRoundTo5Override(nextVal);
                      if (typeof saveSettings === 'function') {
                        void Promise.resolve(saveSettings({ importRoundTo5: nextVal })).catch(
                          () => {}
                        );
                      }
                    }}
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600"
                  />
                  <label
                    htmlFor="roundTo5Checkbox"
                    className="text-xs font-bold text-indigo-900 dark:text-indigo-200 cursor-pointer select-none"
                  >
                    تقريب أسعار البيع تلقائياً إلى أقرب 5 د.ج (لتفادي الكسور النقدية وتسهيل الصرف في
                    نقاط البيع)
                  </label>
                </div>
              )}
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <div className="bg-slate-50 dark:bg-slate-800 px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center gap-2 flex-wrap">
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                    معاينة البيانات (Dry-Run)
                  </h3>
                  <div className="flex items-center gap-2">
                    {invalidEvaluatedRows.length > 0 && (
                      <button
                        type="button"
                        data-testid="download-preview-errors-csv-btn"
                        onClick={() =>
                          downloadErrorsCsv(
                            invalidEvaluatedRows.map(r =>
                              toImportReportErrorEntry(
                                r,
                                activeTab,
                                'preview',
                                'PREVIEW_VALIDATION_ERROR'
                              )
                            ),
                            'preview'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-800 dark:text-rose-200 text-xs font-bold transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        تنزيل الصفوف المرفوضة ({invalidEvaluatedRows.length})
                      </button>
                    )}
                    <span className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold px-2.5 py-1 rounded-full">
                      {validEvaluatedRows.length} صف صالح
                    </span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-right">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-3">#</th>
                        <th className="px-4 py-3">الاسم</th>
                        <th className="px-4 py-3">
                          {activeTab === 'products' ? 'الباركود' : 'رقم الهاتف'}
                        </th>
                        {activeTab === 'products' ? (
                          <>
                            <th className="px-4 py-3">التصنيف</th>
                            <th className="px-4 py-3">التكلفة</th>
                            <th className="px-4 py-3">سعر البيع</th>
                            <th className="px-4 py-3">مخزون المحل</th>
                            <th className="px-4 py-3">المستودع</th>
                            <th className="px-4 py-3">الوحدة</th>
                          </>
                        ) : (
                          <>
                            <th className="px-4 py-3">العنوان</th>
                            <th className="px-4 py-3">الدين الافتتاحي</th>
                            <th className="px-4 py-3">سقف الائتمان</th>
                          </>
                        )}
                        <th className="px-4 py-3">الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {evaluatedPreviewData.map((row, idx) => {
                        const effectiveCost = row.cost ?? 0;
                        const effectiveShopStock = row.stock ?? 0;
                        const effectiveWarehouseStock = row.warehouseStock ?? 0;
                        const isZeroCostWarning =
                          activeTab === 'products' &&
                          row.status === 'valid' &&
                          effectiveCost <= 0 &&
                          effectiveShopStock + effectiveWarehouseStock > 0;
                        const isRoundedUp =
                          activeTab === 'products' &&
                          roundTo5 &&
                          row.effectivePrice > 0 &&
                          row.effectivePrice !== row.price;

                        return (
                          <tr
                            key={idx}
                            className={
                              row.status === 'error'
                                ? 'bg-red-50 dark:bg-red-950/30'
                                : 'bg-white dark:bg-slate-900'
                            }
                          >
                            <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                              {row.row}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{row.name || '-'}</span>
                                {activeTab === 'products' &&
                                  isFractionalImportUnit(row.unitType, row.isScale) && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                                      ميزان
                                    </span>
                                  )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-slate-600 dark:text-slate-300" dir="ltr">
                              {activeTab === 'products' ? row.barcode || '-' : row.phone || '-'}
                            </td>
                            {activeTab === 'products' ? (
                              <>
                                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>{row.category || 'عام'}</span>
                                    {!row.category && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={
                                        isZeroCostWarning
                                          ? 'font-bold text-amber-700 dark:text-amber-300'
                                          : undefined
                                      }
                                    >
                                      {effectiveCost} د.ج
                                    </span>
                                    {row.cost === undefined && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                                  <div className="flex flex-col">
                                    <span className="font-bold">
                                      {row.effectivePrice > 0
                                        ? `${row.effectivePrice} د.ج`
                                        : `${row.price} د.ج`}
                                    </span>
                                    {isRoundedUp && (
                                      <span className="text-[11px] text-indigo-600 dark:text-indigo-400">
                                        خام: <span className="line-through">{row.price} د.ج</span>
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                                  <div className="flex items-center gap-1.5">
                                    <span>{effectiveShopStock}</span>
                                    {row.stock === undefined && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                                  <div className="flex items-center gap-1.5">
                                    <span>{effectiveWarehouseStock}</span>
                                    {row.warehouseStock === undefined && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>
                                      {formatImportUnitLabel(
                                        row.unitType || (row.isScale ? 'kilo' : undefined)
                                      )}
                                    </span>
                                    {!row.unitType && !row.isScale && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                    {row.minStock === undefined && (
                                      <span
                                        className="text-[10px] text-slate-400"
                                        title={`الحد الأدنى الافتراضي: ${DEFAULT_PRODUCT_MIN_STOCK}`}
                                      >
                                        (أدنى: {DEFAULT_PRODUCT_MIN_STOCK})
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                                  {row.address || '-'}
                                </td>
                                <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-mono">
                                  <div className="flex items-center gap-1.5">
                                    <span>
                                      {row.debt !== undefined ? `${row.debt} د.ج` : '0 د.ج'}
                                    </span>
                                    {row.debt === undefined && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-mono">
                                  <div className="flex items-center gap-1.5">
                                    <span>
                                      {row.creditLimit !== undefined
                                        ? `${row.creditLimit} د.ج`
                                        : `${DEFAULT_CUSTOMER_CREDIT_LIMIT} د.ج`}
                                    </span>
                                    {row.creditLimit === undefined && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                        افتراضي
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </>
                            )}
                            <td className="px-4 py-3">
                              {row.status === 'error' ? (
                                <div className="flex items-center gap-1.5 text-red-600 dark:text-red-400 text-xs font-bold">
                                  <AlertCircle className="w-4 h-4" />
                                  {row.error}
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                                  <CheckCircle2 className="w-4 h-4" />
                                  صالح
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {(previewWarnings.zeroCostPositiveStockCount > 0 ||
                previewWarnings.roundedPriceCount > 0 ||
                previewWarnings.defaultCreditCount > 0) && (
                <div
                  role="alert"
                  className="space-y-2 p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200"
                >
                  {previewWarnings.zeroCostPositiveStockCount > 0 && (
                    <div
                      data-testid="zero-cost-preconfirm-warning"
                      className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>
                        تنبيه قبل التأكيد: {previewWarnings.zeroCostPositiveStockCount} منتجات
                        بمخزون موجب وتكلفة 0 د.ج (افتراضي) — تأكد من إدخال التكلفة لتجنب تضخم هامش
                        الربح.
                      </span>
                    </div>
                  )}
                  {previewWarnings.roundedPriceCount > 0 && (
                    <p>
                      • سيتم تقريب سعر البيع إلى أقرب 5 د.ج لعدد {previewWarnings.roundedPriceCount}{' '}
                      منتجات كما هو معروض في عمود «سعر البيع».
                    </p>
                  )}
                  {previewWarnings.defaultCreditCount > 0 && (
                    <p>
                      • سيتم اعتماد سقف الائتمان الافتراضي ({DEFAULT_CUSTOMER_CREDIT_LIMIT} د.ج)
                      لعدد {previewWarnings.defaultCreditCount} زبائن لغيابه في الملف.
                    </p>
                  )}
                </div>
              )}

              {isAdmin && (
                <div className="flex items-center gap-2.5 p-3.5 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl">
                  <input
                    id="backupBeforeImportCheckbox"
                    type="checkbox"
                    checked={backupBeforeImport}
                    onChange={e => setBackupBeforeImport(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 dark:border-slate-600"
                  />
                  <label
                    htmlFor="backupBeforeImportCheckbox"
                    className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-200 cursor-pointer select-none"
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>
                      إنشاء نسخة احتياطية ذرية لقاعدة البيانات قبل بدء الاستيراد (حماية استباقية
                      للتراجع الآمن)
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-3 justify-end pt-4">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isProcessing}
              className="px-6 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={isProcessing || validEvaluatedRows.length === 0}
              className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              تأكيد الاستيراد
            </button>
          </div>
        </div>
      )}

      {offlineErrorMessage && (
        <div
          role="alert"
          data-testid="import-offline-alert"
          className="mt-6 border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <p className="font-bold text-sm text-amber-950 dark:text-amber-100">
              انقطاع الاتصال بالخادم
            </p>
            <p>{offlineErrorMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => setOfflineErrorMessage(null)}
            className="text-xs font-bold text-amber-700 dark:text-amber-300 hover:underline shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {importErrors.length > 0 && (
        <div className="mt-6 border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
            <h4 className="font-bold text-rose-800 dark:text-rose-300 text-sm flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              تفاصيل الصفوف التي تعذر استيرادها ({importErrors.length})
            </h4>
            <div className="flex items-center gap-3">
              {reportErrorEntries.length > 0 && (
                <button
                  type="button"
                  data-testid="download-import-errors-csv-btn"
                  onClick={() => downloadErrorsCsv(reportErrorEntries, 'server')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  تنزيل تقرير الأخطاء (CSV)
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setImportErrors([]);
                  setReportErrorEntries([]);
                }}
                className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300"
              >
                إخفاء
              </button>
            </div>
          </div>
          <ul className="list-disc list-inside text-xs text-rose-700 dark:text-rose-300 space-y-1 max-h-40 overflow-y-auto">
            {importErrors.map((errMsg, index) => (
              <li key={index}>{errMsg}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
