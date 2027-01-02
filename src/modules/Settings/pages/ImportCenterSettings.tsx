import React, { useState, useRef, useMemo } from 'react';
import {
  UploadCloud,
  FileSpreadsheet,
  AlertCircle,
  WifiOff,
  X,
  Users,
  Package,
  Truck,
  Download,
  Image as ImageIcon,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  apiFetch,
  ProductsAPI,
  CustomersAPI,
  SuppliersAPI,
  DocumentsAPI,
  SystemAPI,
} from '../../../api/client';
import { isTransientNetworkError } from '../../../shared/utils/offlineMutation';
import { getAllProductBarcodes } from '../../../shared/utils/scaleBarcode';
import { useStore } from '../../../store/useStore';
import {
  generateUniqueInternalBarcode,
  normalizeSupplierNameKey,
  stripImportControlChars,
} from '../utils/importPreviewHelpers';
import {
  buildImportErrorsCsv,
  buildNegativeStockCsv,
  computeFileSha256Hex,
  normalizeServerImportErrors,
  toImportReportErrorEntry,
  triggerBlobDownload,
  type ImportReportErrorEntry,
  type StructuredImportErrorDetail,
} from '../utils/importErrorReport';
import {
  evaluatePreviewDataset,
  type EvaluatedPreviewDataset,
  type EvaluatedPreviewRow,
  type ExistingProductPriceSnapshot,
  type ImportCanonicalField,
  type ImportColumnMapping,
  type ImportDetectedHeader,
  type ImportEntityType,
  type PreviewRow,
  type ProductImportMode,
} from '../utils/importEvaluator';
import { parseImportFileAsync } from '../utils/importParserClient';
import ImportColumnMapper from '../components/ImportColumnMapper';
import ImportPreviewSection, {
  type PreviewRowInlineEditPatch,
  type PreviewStatusFilter,
} from '../components/ImportPreviewSection';
import BulkImageImportTab from '../components/BulkImageImportTab';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_DISPLAYED_IMPORT_ERRORS = 100;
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

export default function ImportCenterSettings() {
  const currentUser = useStore(state => state.currentUser);
  const existingProducts = useStore(state => state.products);
  const existingCustomers = useStore(state => state.customers);
  const existingSuppliers = useStore(state => state.suppliers);
  const settingsRoundTo5 = useStore(state => state.settings?.importRoundTo5);
  const saveSettings = useStore(state => state.saveSettings);
  const isAdmin = (currentUser?.role?.name || '').toLowerCase() === 'admin';
  const [activeTab, setActiveTab] = useState<'products' | 'customers' | 'suppliers' | 'images'>(
    'products'
  );
  const [productImportMode, setProductImportMode] = useState<ProductImportMode>('insert_only');
  const [updateBuyPrice, setUpdateBuyPrice] = useState<boolean>(false);
  const entityTab: ImportEntityType = activeTab === 'images' ? 'products' : activeTab;
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState<string>('');
  const [backupBeforeImport, setBackupBeforeImport] = useState<boolean>(true);
  const [roundTo5Override, setRoundTo5Override] = useState<boolean | null>(null);
  const roundTo5 =
    roundTo5Override ?? (typeof settingsRoundTo5 === 'boolean' ? settingsRoundTo5 : true);
  const [mergeMultiBarcode, setMergeMultiBarcode] = useState<boolean>(false);
  const [zeroNegativeStock, setZeroNegativeStock] = useState<boolean>(false);
  const [autoKiloForFractional, setAutoKiloForFractional] = useState<boolean>(false);
  const [zeroSubDinarDebt, setZeroSubDinarDebt] = useState<boolean>(true);
  const [excludePlaceholderCustomers, setExcludePlaceholderCustomers] = useState<boolean>(true);
  const [previewData, setPreviewData] = useState<PreviewRow[]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [detectedHeaders, setDetectedHeaders] = useState<ImportDetectedHeader[]>([]);
  const [columnMapping, setColumnMapping] = useState<ImportColumnMapping>({});
  const [autoColumnMapping, setAutoColumnMapping] = useState<ImportColumnMapping>({});
  const [columnMapperExpandedOverride, setColumnMapperExpandedOverride] = useState<boolean | null>(
    null
  );
  const [isDownloadingXlsxTemplate, setIsDownloadingXlsxTemplate] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<PreviewStatusFilter>('all');
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [importBatchId, setImportBatchId] = useState<string>('');
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [reportErrorEntries, setReportErrorEntries] = useState<ImportReportErrorEntry[]>([]);
  const [postImportSkippedPreview, setPostImportSkippedPreview] = useState<{
    entity: ImportEntityType;
    entries: ImportReportErrorEntry[];
  } | null>(null);
  const [offlineErrorMessage, setOfflineErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileSha256Ref = useRef<{
    file: File;
    sha256: string | null;
    promise: Promise<string | null>;
  } | null>(null);
  const parseRequestIdRef = useRef(0);
  const columnMappingRef = useRef<ImportColumnMapping>({});
  const isSubmittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const existingBarcodes = useMemo(
    () => existingProducts.flatMap(p => getAllProductBarcodes(p)),
    [existingProducts]
  );

  const existingBarcodeSet = useMemo(() => new Set(existingBarcodes), [existingBarcodes]);

  const existingProductByBarcodeMap = useMemo(() => {
    const map = new Map<string, ExistingProductPriceSnapshot>();
    for (const p of existingProducts) {
      if (p.status === 'deleted') continue;
      const snap: ExistingProductPriceSnapshot = {
        id: p.id,
        name: p.name,
        barcode: p.barcode,
        sellPrice: Number(p.sellPrice ?? 0),
        buyPrice: Number(p.buyPrice ?? 0),
        ...(p.wholesalePrice !== undefined ? { wholesalePrice: Number(p.wholesalePrice) } : {}),
        ...(p.semiWholesalePrice !== undefined
          ? { semiWholesalePrice: Number(p.semiWholesalePrice) }
          : {}),
        ...(p.creditPrice !== undefined ? { creditPrice: Number(p.creditPrice) } : {}),
      };
      for (const code of getAllProductBarcodes(p)) {
        const clean = code.trim();
        if (clean && !map.has(clean)) {
          map.set(clean, snap);
        }
      }
    }
    return map;
  }, [existingProducts]);

  const existingPhones = useMemo(() => {
    if (activeTab === 'suppliers') {
      return (existingSuppliers || [])
        .filter(s => !s.isArchived && (s as { status?: string }).status !== 'archived')
        .map(s => (s.phone || '').trim())
        .filter(Boolean);
    }
    return (existingCustomers || [])
      .filter(c => (c as { status?: string }).status !== 'archived')
      .map(c => (c.phone || '').trim())
      .filter(Boolean);
  }, [activeTab, existingCustomers, existingSuppliers]);

  const existingPhoneSet = useMemo(() => new Set(existingPhones), [existingPhones]);

  const existingSupplierNames = useMemo(
    () =>
      (existingSuppliers || [])
        .filter(s => !s.isArchived && (s as { status?: string }).status !== 'archived')
        .map(s => normalizeSupplierNameKey(s.name || ''))
        .filter(Boolean),
    [existingSuppliers]
  );

  const existingSupplierNameSet = useMemo(
    () => new Set(existingSupplierNames),
    [existingSupplierNames]
  );

  const evaluatedDataset = useMemo<EvaluatedPreviewDataset>(
    () =>
      evaluatePreviewDataset(previewData, entityTab, {
        roundTo5,
        productImportMode: activeTab === 'products' ? productImportMode : 'insert_only',
        updateBuyPrice: activeTab === 'products' && updateBuyPrice,
        mergeMultiBarcode,
        zeroNegativeStock,
        autoKiloForFractional,
        zeroSubDinarDebt,
        excludePlaceholderCustomers,
        existingBarcodeSet,
        existingProductByBarcodeMap,
        existingPhoneSet,
        existingSupplierNameSet,
      }),
    [
      activeTab,
      entityTab,
      autoKiloForFractional,
      excludePlaceholderCustomers,
      existingBarcodeSet,
      existingProductByBarcodeMap,
      existingPhoneSet,
      existingSupplierNameSet,
      mergeMultiBarcode,
      previewData,
      productImportMode,
      roundTo5,
      updateBuyPrice,
      zeroNegativeStock,
      zeroSubDinarDebt,
    ]
  );

  const evaluatedPreviewData = evaluatedDataset.rows;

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
        smallPriceRoundTo5Count: evaluatedDataset.stats.smallPriceRoundTo5Count,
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
      smallPriceRoundTo5Count: 0,
      defaultCreditCount,
    };
  }, [activeTab, evaluatedDataset.stats.smallPriceRoundTo5Count, roundTo5, validEvaluatedRows]);

  const runParseForFile = async (
    selected: File,
    kind: 'csv' | 'excel',
    requestedSheet?: string,
    customMapping?: ImportColumnMapping
  ) => {
    const requestId = ++parseRequestIdRef.current;
    setIsProcessing(true);
    setProcessingLabel(
      kind === 'excel' ? 'جاري قراءة ورقة Excel وتحليل البيانات في الخلفية...' : ''
    );

    try {
      const parsed = await parseImportFileAsync({
        file: selected,
        kind,
        activeTab: entityTab,
        sheetName: requestedSheet,
        existingBarcodes,
        existingPhones,
        existingSupplierNames,
        ...(customMapping ? { columnMapping: customMapping } : {}),
      });
      if (requestId !== parseRequestIdRef.current) return;

      setSheetNames(parsed.sheetNames);
      setSelectedSheet(parsed.selectedSheet);
      setDetectedHeaders(parsed.detectedHeaders);
      columnMappingRef.current = parsed.appliedMapping;
      setColumnMapping(parsed.appliedMapping);
      if (!customMapping) {
        setAutoColumnMapping(parsed.appliedMapping);
      }
      setPreviewData(parsed.rows);
      setStatusFilter('all');
      setCurrentPage(1);

      if (kind === 'excel' && parsed.rows.length === 0 && parsed.sheetNames.length > 1) {
        toast('الصفحة المحددة لا تحتوي على صفوف بيانات، يمكنك اختيار ورقة أخرى.', {
          icon: 'ℹ️',
        });
      }
    } catch (err: unknown) {
      if (requestId !== parseRequestIdRef.current) return;
      const msg = err instanceof Error ? err.message : 'تعذر قراءة الملف';
      if (kind === 'excel') {
        toast.error(`حدث خطأ أثناء قراءة الملف: ${msg}`);
      } else {
        toast.error(msg === 'تعذر قراءة الملف' ? 'حدث خطأ أثناء قراءة ملف CSV' : msg);
      }
      if (!requestedSheet && !customMapping) {
        setSheetNames([]);
        setSelectedSheet('');
        setDetectedHeaders([]);
        columnMappingRef.current = {};
        setColumnMapping({});
        setAutoColumnMapping({});
        setPreviewData([]);
      }
    } finally {
      if (requestId === parseRequestIdRef.current) {
        setProcessingLabel('');
        setIsProcessing(false);
      }
    }
  };

  const processFile = async (selected: File) => {
    const lowerName = selected.name.toLowerCase();
    const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
    const isCsv = lowerName.endsWith('.csv');

    if (!isExcel && !isCsv) {
      toast.error('الرجاء اختيار ملف Excel (.xlsx, .xls) أو CSV صالح');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    if (selected.size > MAX_FILE_SIZE_BYTES) {
      toast.error('حجم الملف يتجاوز الحد الأقصى المسموح به (10MB)');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setImportErrors([]);
    setReportErrorEntries([]);
    setPostImportSkippedPreview(null);
    setOfflineErrorMessage(null);
    setImportBatchId(createImportBatchId());
    setImportProgress(null);
    setSheetNames([]);
    setSelectedSheet('');
    setDetectedHeaders([]);
    columnMappingRef.current = {};
    setColumnMapping({});
    setAutoColumnMapping({});
    setColumnMapperExpandedOverride(null);
    setMergeMultiBarcode(false);
    setZeroNegativeStock(false);
    setAutoKiloForFractional(false);
    setZeroSubDinarDebt(true);
    setExcludePlaceholderCustomers(true);
    setPreviewData([]);
    setStatusFilter('all');
    setCurrentPage(1);
    setFile(selected);
    const shaPromise = computeFileSha256Hex(selected).then(hex => {
      if (fileSha256Ref.current?.file === selected) {
        fileSha256Ref.current.sha256 = hex;
      }
      return hex;
    });
    fileSha256Ref.current = { file: selected, sha256: null, promise: shaPromise };

    await runParseForFile(selected, isExcel ? 'excel' : 'csv');
  };

  const handleSheetChange = async (nextSheet: string) => {
    if (!file || isProcessing || isSubmittingRef.current) return;
    setSelectedSheet(nextSheet);
    setDetectedHeaders([]);
    columnMappingRef.current = {};
    setColumnMapping({});
    setAutoColumnMapping({});
    setColumnMapperExpandedOverride(null);
    setMergeMultiBarcode(false);
    setZeroNegativeStock(false);
    setAutoKiloForFractional(false);
    setZeroSubDinarDebt(true);
    setExcludePlaceholderCustomers(true);
    setImportErrors([]);
    setReportErrorEntries([]);
    setPostImportSkippedPreview(null);
    setOfflineErrorMessage(null);
    setImportBatchId(createImportBatchId());
    await runParseForFile(file, 'excel', nextSheet);
  };

  const getFileKind = (targetFile: File): 'csv' | 'excel' => {
    const lowerName = targetFile.name.toLowerCase();
    return lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls') ? 'excel' : 'csv';
  };

  const handleColumnMappingChange = async (field: ImportCanonicalField, nextHeaderKey: string) => {
    if (!file || isSubmittingRef.current) return;
    const nextMapping: ImportColumnMapping = {
      ...columnMappingRef.current,
      [field]: nextHeaderKey,
    };
    columnMappingRef.current = nextMapping;
    setColumnMapping(nextMapping);
    setImportErrors([]);
    setReportErrorEntries([]);
    setPostImportSkippedPreview(null);
    setOfflineErrorMessage(null);
    setImportBatchId(createImportBatchId());
    await runParseForFile(file, getFileKind(file), selectedSheet || undefined, nextMapping);
  };

  const handleResetColumnMapping = async () => {
    if (!file || isSubmittingRef.current) return;
    columnMappingRef.current = { ...autoColumnMapping };
    setColumnMapping({ ...autoColumnMapping });
    setImportErrors([]);
    setReportErrorEntries([]);
    setPostImportSkippedPreview(null);
    setOfflineErrorMessage(null);
    setImportBatchId(createImportBatchId());
    await runParseForFile(file, getFileKind(file), selectedSheet || undefined);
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
    parseRequestIdRef.current++;
    setFile(null);
    fileSha256Ref.current = null;
    setPreviewData([]);
    setSheetNames([]);
    setSelectedSheet('');
    setDetectedHeaders([]);
    columnMappingRef.current = {};
    setColumnMapping({});
    setAutoColumnMapping({});
    setColumnMapperExpandedOverride(null);
    setMergeMultiBarcode(false);
    setZeroNegativeStock(false);
    setAutoKiloForFractional(false);
    setZeroSubDinarDebt(true);
    setExcludePlaceholderCustomers(true);
    setStatusFilter('all');
    setCurrentPage(1);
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

    if (activeTab === 'suppliers') {
      try {
        const supRes = await SuppliersAPI.getAll();
        if (supRes && Array.isArray(supRes.suppliers)) {
          const { parseSupplier } = await import('../../../shared/utils/parseProduct');
          await useStore.getState().setSuppliers(supRes.suppliers.map(parseSupplier));
        }
        const docsRes = await DocumentsAPI.getAll();
        if (Array.isArray(docsRes)) {
          const { parseDocument } = await import('../../../shared/utils/parseProduct');
          await useStore.getState().setDocuments(docsRes.map(parseDocument));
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
    setIsSubmitting(true);
    setIsProcessing(true);
    setProcessingLabel('');
    setImportErrors([]);
    setReportErrorEntries([]);
    setPostImportSkippedPreview(null);
    setOfflineErrorMessage(null);

    let totalImported = 0;
    let totalUpdated = 0;
    let totalCreated = 0;
    let totalUnchanged = 0;
    let totalSkipped = 0;
    let totalZeroCost = 0;
    let allDuplicate = true;
    const isPriceUpdateRequest = activeTab === 'products' && productImportMode !== 'insert_only';
    const serverErrors: string[] = [];
    const serverErrorEntries: ImportReportErrorEntry[] = [];
    const chunks = chunkItems(validRows, IMPORT_CHUNK_SIZE);
    const submittedRowsByNumber = new Map<number, ImportReportErrorEntry>(
      validRows.map(r => [r.row, toImportReportErrorEntry(r, entityTab, 'server')])
    );
    const skippedPreviewEntriesForPostImport = invalidEvaluatedRows.map(r =>
      toImportReportErrorEntry(r, entityTab, 'preview', 'PREVIEW_VALIDATION_ERROR')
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

      const shaEntry = file && fileSha256Ref.current?.file === file ? fileSha256Ref.current : null;
      const resolvedSha256 = shaEntry
        ? (shaEntry.sha256 ??
          (await Promise.race([
            shaEntry.promise,
            new Promise<null>(resolve => setTimeout(() => resolve(null), 500)),
          ])))
        : null;
      const zeroedCountForAudit =
        activeTab === 'products' && zeroNegativeStock
          ? validRows.filter(r => r.negativeStockZeroed).length
          : 0;
      const mergedGroupsForAudit =
        activeTab === 'products' && mergeMultiBarcode
          ? validRows.filter(r => (r.sourceRowNumbers?.length ?? 1) > 1).length
          : 0;
      const subDinarZeroedForAudit =
        (activeTab === 'customers' || activeTab === 'suppliers') && zeroSubDinarDebt
          ? validRows.filter(r => r.subDinarDebtZeroed).length
          : 0;
      const excludedPlaceholdersForAudit =
        activeTab === 'customers' && excludePlaceholderCustomers
          ? evaluatedDataset.stats.placeholderCustomerRowCount
          : 0;
      const importMeta = file
        ? {
            fileName: file.name,
            ...(resolvedSha256 ? { fileSha256: resolvedSha256 } : {}),
            totalRows: validRows.length,
            ...(zeroedCountForAudit > 0 ? { negativeZeroedCount: zeroedCountForAudit } : {}),
            ...(mergedGroupsForAudit > 0 ? { mergedMultiBarcodeGroups: mergedGroupsForAudit } : {}),
            ...(subDinarZeroedForAudit > 0 ? { subDinarZeroedCount: subDinarZeroedForAudit } : {}),
            ...(excludedPlaceholdersForAudit > 0
              ? { excludedPlaceholderCount: excludedPlaceholdersForAudit }
              : {}),
          }
        : undefined;

      const endpoint =
        activeTab === 'products'
          ? isPriceUpdateRequest
            ? '/api/import/products/update-prices'
            : '/api/import/products'
          : activeTab === 'suppliers'
            ? '/api/import/suppliers'
            : '/api/import/customers';
      const payloadKey =
        activeTab === 'products'
          ? 'products'
          : activeTab === 'suppliers'
            ? 'suppliers'
            : 'customers';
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
                name: stripImportControlChars(r.name).trim(),
                barcode: stripImportControlChars(r.barcode).trim(),
                ...(r.additionalBarcodes && r.additionalBarcodes.length > 0
                  ? { additionalBarcodes: r.additionalBarcodes }
                  : {}),
                price: r.price,
                ...(r.wholesalePrice !== undefined ? { wholesalePrice: r.wholesalePrice } : {}),
                ...(r.semiWholesalePrice !== undefined
                  ? { semiWholesalePrice: r.semiWholesalePrice }
                  : {}),
                ...(r.creditPrice !== undefined ? { creditPrice: r.creditPrice } : {}),
                ...(r.category ? { category: stripImportControlChars(r.category).trim() } : {}),
                ...(r.cost !== undefined ? { cost: r.cost } : {}),
                ...(r.stock !== undefined ? { stock: r.stock } : {}),
                ...(r.warehouseStock !== undefined ? { warehouseStock: r.warehouseStock } : {}),
                ...(r.unitType ? { unitType: r.unitType } : {}),
                ...(r.isScale !== undefined ? { isScale: r.isScale } : {}),
                ...(r.minStock !== undefined ? { minStock: r.minStock } : {}),
              }))
            : activeTab === 'suppliers'
              ? chunk.map(r => ({
                  row: r.row,
                  name: stripImportControlChars(r.name).trim(),
                  phone: stripImportControlChars(r.phone || '').trim(),
                  ...(r.company ? { company: stripImportControlChars(r.company).trim() } : {}),
                  ...(r.address ? { address: stripImportControlChars(r.address).trim() } : {}),
                  ...(r.category ? { category: stripImportControlChars(r.category).trim() } : {}),
                  ...(r.debt !== undefined ? { debt: r.debt } : {}),
                  ...(r.creditLimit !== undefined ? { creditLimit: r.creditLimit } : {}),
                  ...(r.notes ? { notes: stripImportControlChars(r.notes).trim() } : {}),
                }))
              : chunk.map(r => ({
                  row: r.row,
                  name: stripImportControlChars(r.name).trim(),
                  phone: stripImportControlChars(r.phone || '').trim(),
                  ...(r.address ? { address: stripImportControlChars(r.address).trim() } : {}),
                  ...(r.debt !== undefined ? { debt: r.debt } : {}),
                  ...(r.creditLimit !== undefined ? { creditLimit: r.creditLimit } : {}),
                }));

        const payloadBody =
          activeTab === 'products'
            ? isPriceUpdateRequest
              ? {
                  [payloadKey]: payloadRows,
                  mode: productImportMode,
                  roundTo5,
                  updateBuyPrice,
                  importBatchId: batchId,
                  ...(importMeta ? { importMeta } : {}),
                }
              : {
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
            updated?: number;
            created?: number;
            unchanged?: number;
            previousImported?: number;
            previousUpdated?: number;
            previousCreated?: number;
            duplicate?: boolean;
            skipped?: number;
            zeroCostCount?: number;
            errors?: unknown[];
            errorDetails?: StructuredImportErrorDetail[];
          }>(endpoint, {
            method: 'POST',
            timeoutMs: 60000,
            retries: 0,
            headers: {
              'Idempotency-Key': isPriceUpdateRequest
                ? `${batchId}:price-chunk:${chunkIndex}`
                : `${batchId}:chunk:${chunkIndex}`,
            },
            body: JSON.stringify(payloadBody),
          });

          if (!data.duplicate) {
            allDuplicate = false;
          }
          const chunkImported = data.duplicate
            ? Number(data.previousImported ?? data.imported ?? 0)
            : Number(data.imported ?? 0);
          const chunkUpdated = data.duplicate
            ? Number(data.previousUpdated ?? data.updated ?? 0)
            : Number(data.updated ?? 0);
          const chunkCreated = data.duplicate
            ? Number(data.previousCreated ?? data.created ?? 0)
            : Number(data.created ?? 0);
          totalImported += chunkImported;
          totalUpdated += chunkUpdated;
          totalCreated += chunkCreated;
          totalUnchanged += Number(data.unchanged ?? 0);
          totalSkipped += Number(data.skipped ?? 0);
          totalZeroCost += Number(data.zeroCostCount ?? 0);
          if (Array.isArray(data.errors) && data.errors.length > 0) {
            serverErrors.push(...data.errors.map(e => String(e)));
          }
          const normalizedChunkErrors = normalizeServerImportErrors(
            entityTab,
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
      } else if (isPriceUpdateRequest) {
        const unchangedNote =
          totalUnchanged + evaluatedDataset.stats.unchangedPriceCount > 0
            ? `، مطابق ${totalUnchanged + evaluatedDataset.stats.unchangedPriceCount}`
            : '';
        const createdNote = totalCreated > 0 ? `، إضافة ${totalCreated} منتج جديد` : '';
        toast.success(
          `تم تحديث أسعار ${totalUpdated} منتج بنجاح${createdNote}${unchangedNote} (تخطي ${totalSkipped})`
        );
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
      if (skippedPreviewEntriesForPostImport.length > 0) {
        setPostImportSkippedPreview({
          entity: entityTab,
          entries: skippedPreviewEntriesForPostImport,
        });
      } else {
        setPostImportSkippedPreview(null);
      }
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
      setIsSubmitting(false);
      setIsProcessing(false);
      setProcessingLabel('');
      setImportProgress(null);
    }
  };

  const triggerCsvDownload = (csvContent: string, filename: string) => {
    triggerBlobDownload(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), filename);
  };

  const handleDownloadNegativeStockCsv = () => {
    const negRows = evaluatedDataset.negativeRowsRaw;
    if (negRows.length === 0) return;
    const csvContent = buildNegativeStockCsv(negRows);
    triggerCsvDownload(csvContent, 'superpos_negative_stock_report.csv');
    toast.success(`تم تنزيل تقرير السالب (${negRows.length} منتج)`);
  };

  const handleUpdatePreviewRow = (
    targetRow: EvaluatedPreviewRow,
    patch: PreviewRowInlineEditPatch
  ) => {
    setImportBatchId(createImportBatchId());
    const targetRowNums = targetRow.sourceRowNumbers?.length
      ? targetRow.sourceRowNumbers
      : [targetRow.row];
    const primaryRowNum = targetRowNums[0] ?? targetRow.row;
    const collapsedRowNumSet = new Set(targetRowNums.slice(1));

    setPreviewData(prev =>
      prev
        .filter(r => !collapsedRowNumSet.has(r.row))
        .map(r => {
          if (r.row !== primaryRowNum) return r;
          if (activeTab !== 'products') {
            const { debt: _oldDebt, creditLimit: _oldCreditLimit, ...restCust } = r;
            const cleanPhone = patch.phone ?? r.phone ?? '';
            return {
              ...restCust,
              name: patch.name,
              barcode: cleanPhone,
              phone: cleanPhone,
              ...(activeTab === 'suppliers' && patch.company !== undefined
                ? { company: patch.company }
                : {}),
              address: patch.address ?? r.address ?? '',
              ...(patch.debt !== undefined ? { debt: patch.debt } : {}),
              ...(patch.creditLimit !== undefined ? { creditLimit: patch.creditLimit } : {}),
              ...(activeTab === 'suppliers' && patch.notes !== undefined
                ? { notes: patch.notes }
                : {}),
            };
          }
          const { cost: _oldCost, stock: _oldStock, warehouseStock: _oldWarehouse, ...rest } = r;
          return {
            ...rest,
            name: patch.name,
            barcode: patch.barcode ?? r.barcode,
            additionalBarcodes: patch.additionalBarcodes ?? r.additionalBarcodes,
            price: patch.price ?? r.price,
            unitType: patch.unitType ?? r.unitType,
            isScale: patch.isScale ?? r.isScale,
            ...(patch.cost !== undefined ? { cost: patch.cost } : {}),
            ...(patch.stock !== undefined ? { stock: patch.stock } : {}),
            ...(patch.warehouseStock !== undefined ? { warehouseStock: patch.warehouseStock } : {}),
          };
        })
    );
  };

  const handleGenerateBarcodeForRow = (targetRow: EvaluatedPreviewRow): string => {
    setImportBatchId(createImportBatchId());
    const usedBarcodes = new Set<string>(existingBarcodeSet);
    for (const r of previewData) {
      if (r.barcode) usedBarcodes.add(r.barcode);
      if (r.additionalBarcodes) {
        for (const extra of r.additionalBarcodes) {
          if (extra) usedBarcodes.add(extra);
        }
      }
    }
    const generated = generateUniqueInternalBarcode(usedBarcodes);
    const targetRowNums = targetRow.sourceRowNumbers?.length
      ? targetRow.sourceRowNumbers
      : [targetRow.row];
    const primaryRowNum = targetRowNums[0] ?? targetRow.row;
    const collapsedRowNumSet = new Set(targetRowNums.slice(1));
    const preservedExtras =
      targetRow.additionalBarcodes && targetRow.additionalBarcodes.length > 0
        ? targetRow.additionalBarcodes
        : undefined;

    setPreviewData(prev =>
      prev
        .filter(r => !collapsedRowNumSet.has(r.row))
        .map(r =>
          r.row === primaryRowNum
            ? {
                ...r,
                barcode: generated,
                ...(preservedExtras ? { additionalBarcodes: preservedExtras } : {}),
              }
            : r
        )
    );
    return generated;
  };

  const downloadErrorsCsv = (
    entries: ImportReportErrorEntry[],
    filenameSuffix: string,
    targetEntity: ImportEntityType = entityTab
  ) => {
    if (entries.length === 0) return;
    const csvContent = buildImportErrorsCsv(targetEntity, entries);
    const filename = `superpos_${targetEntity}_errors_${filenameSuffix}.csv`;
    triggerCsvDownload(csvContent, filename);
    toast.success(`تم تنزيل تقرير الأخطاء (${entries.length} صف)`);
  };

  const handleDownloadXlsxTemplate = async (type: 'products' | 'customers' | 'suppliers') => {
    if (isDownloadingXlsxTemplate) return;
    setIsDownloadingXlsxTemplate(true);
    try {
      const { downloadImportXlsxTemplate } = await import('../utils/importXlsxTemplate');
      downloadImportXlsxTemplate(type);
      const label =
        type === 'products' ? 'المنتجات' : type === 'suppliers' ? 'الموردين' : 'الزبائن';
      toast.success(`تم تنزيل نموذج Excel (${label}) بنجاح`);
    } catch {
      toast.error('تعذر إنشاء ملف نموذج Excel');
    } finally {
      setIsDownloadingXlsxTemplate(false);
    }
  };

  const downloadTemplate = (type: 'products' | 'customers' | 'suppliers') => {
    const csvContent =
      type === 'products'
        ? '\uFEFFاسم,باركود,سعر,التكلفة,المخزون,مخزون المستودع,التصنيف,نوع الوحدة,ميزان,الحد الأدنى,باركودات إضافية\n' +
          'حليب كانديا 1 لتر,6130001001,150,130,50,20,ألبان وأجبان,قطعة,لا,10,6130001001999\n' +
          'زيت إيليو 5 لتر,6130001002,650,600,30,10,مواد غذائية,قطعة,لا,5,\n' +
          'لحم غنم طازج,6130001003,1850,1650,12.5,0,لحوم,كيلو,نعم,3,\n'
        : type === 'suppliers'
          ? '\uFEFFالمورد,رقم الهاتف,الشركة,العنوان,الفئة,الدين الحالي,سقف الائتمان,كود المورد\n' +
            'مؤسسة البركة للتوزيع,0661234567,شركة البركة,الجزائر العاصمة,مواد غذائية عامة,120000,500000,SUP-01\n' +
            'موزع المشروبات حمود,0550987654,حمود بوعلام,بلوزداد,مشروبات,0,300000,SUP-02\n'
          : '\uFEFFالاسم,رقم الهاتف,العنوان,الدين الافتتاحي,سقف الائتمان\n' +
            'محمد بن علي,0550123456,حي 5 جويلية باب الزوار,0,20000\n' +
            'أحمد قاسمي,0661987654,شارع ديدوش مراد الجزائر,15000,30000\n' +
            'مؤسسة النور,0770334455,المنطقة الصناعية الرويبة,0,50000\n';

    const filename =
      type === 'products'
        ? 'superpos_products_template.csv'
        : type === 'suppliers'
          ? 'superpos_suppliers_template.csv'
          : 'superpos_customers_template.csv';
    const label = type === 'products' ? 'المنتجات' : type === 'suppliers' ? 'الموردين' : 'الزبائن';
    triggerCsvDownload(csvContent, filename);
    toast.success(`تم تنزيل نموذج ${label} بنجاح`);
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
          قم باستيراد المنتجات والزبائن والموردين دفعة واحدة عبر ملفات Excel (.xlsx / .xls) أو ملفات
          CSV.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <button
          type="button"
          disabled={isProcessing || isSubmitting}
          onClick={() => {
            if (activeTab === 'products' || isProcessing || isSubmitting) return;
            setActiveTab('products');
            setImportErrors([]);
            setReportErrorEntries([]);
            setPostImportSkippedPreview(null);
            handleCancel();
          }}
          className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors disabled:opacity-60 ${
            activeTab === 'products'
              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Package
            className={`w-7 h-7 mb-2 ${activeTab === 'products' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
          />
          <span className="font-bold text-sm">استيراد المنتجات</span>
        </button>
        <button
          type="button"
          disabled={isProcessing || isSubmitting}
          onClick={() => {
            if (activeTab === 'customers' || isProcessing || isSubmitting) return;
            setActiveTab('customers');
            setImportErrors([]);
            setReportErrorEntries([]);
            setPostImportSkippedPreview(null);
            handleCancel();
          }}
          className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors disabled:opacity-60 ${
            activeTab === 'customers'
              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Users
            className={`w-7 h-7 mb-2 ${activeTab === 'customers' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
          />
          <span className="font-bold text-sm">استيراد الزبائن</span>
        </button>
        <button
          type="button"
          disabled={isProcessing || isSubmitting}
          onClick={() => {
            if (activeTab === 'suppliers' || isProcessing || isSubmitting) return;
            setActiveTab('suppliers');
            setImportErrors([]);
            setReportErrorEntries([]);
            setPostImportSkippedPreview(null);
            handleCancel();
          }}
          className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors disabled:opacity-60 ${
            activeTab === 'suppliers'
              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Truck
            className={`w-7 h-7 mb-2 ${activeTab === 'suppliers' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
          />
          <span className="font-bold text-sm">استيراد الموردين</span>
        </button>
        <button
          type="button"
          data-testid="import-tab-images-btn"
          disabled={isProcessing || isSubmitting}
          onClick={() => {
            if (activeTab === 'images' || isProcessing || isSubmitting) return;
            setActiveTab('images');
            setImportErrors([]);
            setReportErrorEntries([]);
            setPostImportSkippedPreview(null);
            handleCancel();
          }}
          className={`flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors disabled:opacity-60 ${
            activeTab === 'images'
              ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <ImageIcon
            className={`w-7 h-7 mb-2 ${activeTab === 'images' ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
          />
          <span className="font-bold text-sm">صور المنتجات</span>
        </button>
      </div>

      {activeTab === 'images' ? (
        <BulkImageImportTab />
      ) : (
        <>
          {/* Product Import Mode Selector (Insert / Update Prices Only / Upsert) */}
          {activeTab === 'products' && (
            <div
              data-testid="product-import-mode-selector"
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-5"
            >
              <button
                type="button"
                data-testid="product-import-mode-insert"
                disabled={isProcessing || isSubmitting}
                onClick={() => {
                  setProductImportMode('insert_only');
                  setImportBatchId(createImportBatchId());
                  setStatusFilter('all');
                  setCurrentPage(1);
                }}
                className={`text-right rounded-xl border-2 p-3 transition-colors disabled:opacity-50 ${
                  productImportMode === 'insert_only'
                    ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="block text-xs font-black text-slate-800 dark:text-slate-100">
                  إضافة منتجات جديدة فقط
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  يتخطى أي باركود موجود مسبقاً في المخزون.
                </span>
              </button>
              <button
                type="button"
                data-testid="product-import-mode-update-prices"
                disabled={isProcessing || isSubmitting}
                onClick={() => {
                  setProductImportMode('update_prices_only');
                  setImportBatchId(createImportBatchId());
                  setStatusFilter('all');
                  setCurrentPage(1);
                }}
                className={`text-right rounded-xl border-2 p-3 transition-colors disabled:opacity-50 ${
                  productImportMode === 'update_prices_only'
                    ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="block text-xs font-black text-slate-800 dark:text-slate-100">
                  تحديث أسعار الموجود فقط
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  يكفي عمودا الباركود والسعر دون المساس بالكميات.
                </span>
              </button>
              <button
                type="button"
                data-testid="product-import-mode-upsert"
                disabled={isProcessing || isSubmitting}
                onClick={() => {
                  setProductImportMode('upsert_prices_and_new');
                  setImportBatchId(createImportBatchId());
                  setStatusFilter('all');
                  setCurrentPage(1);
                }}
                className={`text-right rounded-xl border-2 p-3 transition-colors disabled:opacity-50 ${
                  productImportMode === 'upsert_prices_and_new'
                    ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="block text-xs font-black text-slate-800 dark:text-slate-100">
                  تحديث الأسعار + إضافة الجديد
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  يحدّث أسعار الموجود ويضيف الأصناف الجديدة فقط.
                </span>
              </button>
            </div>
          )}

          {/* Official XLSX & CSV Sample Template Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3.5 mb-6">
            <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                تجهيز البيانات: حمّل النموذج الرسمي بصيغة Excel (.xlsx) أو CSV المتوافق مع العربية
                (UTF-8).
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <button
                type="button"
                data-testid={`download-${entityTab}-xlsx-template-btn`}
                disabled={isDownloadingXlsxTemplate}
                onClick={() => void handleDownloadXlsxTemplate(entityTab)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors shadow-sm shrink-0 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                تحميل نموذج Excel (.xlsx)
              </button>
              <button
                type="button"
                data-testid={`download-${entityTab}-template-btn`}
                onClick={() => downloadTemplate(entityTab)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors shadow-sm shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                تحميل نموذج CSV{' '}
                {entityTab === 'products'
                  ? 'المنتجات'
                  : entityTab === 'suppliers'
                    ? 'الموردين'
                    : 'الزبائن'}
              </button>
            </div>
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
              <div className="flex items-center justify-between gap-3 flex-wrap p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="w-8 h-8 text-emerald-500" />
                  <div>
                    <p className="font-bold text-slate-800 dark:text-slate-100">{file.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {(file.size / 1024).toFixed(2)} KB
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  {sheetNames.length > 1 && (
                    <div
                      data-testid="import-sheet-selector"
                      className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5"
                    >
                      <label
                        htmlFor="importSheetSelect"
                        className="text-xs font-bold text-slate-600 dark:text-slate-300"
                      >
                        ورقة العمل ({sheetNames.length} أوراق):
                      </label>
                      <select
                        id="importSheetSelect"
                        data-testid="import-sheet-select"
                        value={selectedSheet}
                        disabled={isProcessing}
                        onChange={e => void handleSheetChange(e.target.value)}
                        className="text-xs font-bold text-slate-800 dark:text-slate-100 bg-transparent focus:outline-none disabled:opacity-50"
                      >
                        {sheetNames.map(sheet => (
                          <option key={sheet} value={sheet}>
                            {sheet}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button
                    onClick={handleCancel}
                    disabled={isProcessing}
                    className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors disabled:opacity-40"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <ImportColumnMapper
                activeTab={entityTab}
                productImportMode={activeTab === 'products' ? productImportMode : 'insert_only'}
                detectedHeaders={detectedHeaders}
                columnMapping={columnMapping}
                autoColumnMapping={autoColumnMapping}
                expandedOverride={columnMapperExpandedOverride}
                onToggleExpanded={setColumnMapperExpandedOverride}
                isProcessing={isSubmitting}
                onMappingChange={(field, nextHeaderKey) =>
                  void handleColumnMappingChange(field, nextHeaderKey)
                }
                onResetMapping={() => void handleResetColumnMapping()}
              />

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
                <>
                  {activeTab === 'products' &&
                    (() => {
                      const validBarcodes = validEvaluatedRows
                        .map(r => stripImportControlChars(r.barcode || '').trim())
                        .filter(Boolean);
                      const shortSerialCount = validBarcodes.filter(b =>
                        /^\d{1,4}$/.test(b)
                      ).length;
                      const urlBarcodeCount = validBarcodes.filter(
                        b => /https?:\/\//i.test(b) || b.includes('\\000026')
                      ).length;
                      const shortPct =
                        validBarcodes.length > 0
                          ? (shortSerialCount / validBarcodes.length) * 100
                          : 0;
                      if (shortPct < 20 && urlBarcodeCount === 0) return null;
                      return (
                        <div
                          data-testid="import-barcode-hygiene-warning"
                          className="mb-4 p-4 rounded-xl border-2 border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 text-xs font-bold space-y-1.5"
                        >
                          {shortPct >= 20 && (
                            <p>
                              ⚠️ تحذير خطير — عمود الباركود يحتوي على {shortSerialCount} كوداً
                              تسلسلياً قصيراً (1–4 أرقام بنسبة {shortPct.toFixed(0)}%). تأكد أنك لم
                              تربط عمود الباركود بعمود تسلسلي مثل SansNom1 حتى لا تنشئ آلاف المنتجات
                              المكررة!
                            </p>
                          )}
                          {urlBarcodeCount > 0 && (
                            <p>
                              ⚠️ تم اكتشاف {urlBarcodeCount} باركود عبارة عن رابط URL تالف — سيتم
                              تجاهلها تلقائياً لحماية قاعدة البيانات.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  <ImportPreviewSection
                    activeTab={entityTab}
                    productImportMode={activeTab === 'products' ? productImportMode : 'insert_only'}
                    updateBuyPrice={updateBuyPrice}
                    onUpdateBuyPriceChange={nextVal => {
                      setUpdateBuyPrice(nextVal);
                      setImportBatchId(createImportBatchId());
                    }}
                    evaluatedPreviewData={evaluatedPreviewData}
                    validEvaluatedRows={validEvaluatedRows}
                    invalidEvaluatedRows={invalidEvaluatedRows}
                    previewWarnings={previewWarnings}
                    datasetStats={evaluatedDataset.stats}
                    roundTo5={roundTo5}
                    onRoundTo5Change={nextVal => {
                      setRoundTo5Override(nextVal);
                      setImportBatchId(createImportBatchId());
                      setCurrentPage(1);
                      if (typeof saveSettings === 'function') {
                        void Promise.resolve(saveSettings({ importRoundTo5: nextVal })).catch(
                          () => {}
                        );
                      }
                    }}
                    mergeMultiBarcode={mergeMultiBarcode}
                    onMergeMultiBarcodeChange={nextVal => {
                      setMergeMultiBarcode(nextVal);
                      setImportBatchId(createImportBatchId());
                      setCurrentPage(1);
                    }}
                    zeroNegativeStock={zeroNegativeStock}
                    onZeroNegativeStockChange={nextVal => {
                      setZeroNegativeStock(nextVal);
                      setImportBatchId(createImportBatchId());
                      setCurrentPage(1);
                    }}
                    autoKiloForFractional={autoKiloForFractional}
                    onAutoKiloForFractionalChange={nextVal => {
                      setAutoKiloForFractional(nextVal);
                      setImportBatchId(createImportBatchId());
                      setCurrentPage(1);
                    }}
                    zeroSubDinarDebt={zeroSubDinarDebt}
                    onZeroSubDinarDebtChange={nextVal => {
                      setZeroSubDinarDebt(nextVal);
                      setImportBatchId(createImportBatchId());
                      setCurrentPage(1);
                    }}
                    excludePlaceholderCustomers={excludePlaceholderCustomers}
                    onExcludePlaceholderCustomersChange={nextVal => {
                      setExcludePlaceholderCustomers(nextVal);
                      setImportBatchId(createImportBatchId());
                      setCurrentPage(1);
                    }}
                    onDownloadNegativeStockCsv={handleDownloadNegativeStockCsv}
                    onUpdatePreviewRow={handleUpdatePreviewRow}
                    onGenerateBarcodeForRow={handleGenerateBarcodeForRow}
                    statusFilter={statusFilter}
                    onStatusFilterChange={nextFilter => {
                      setStatusFilter(nextFilter);
                      setCurrentPage(1);
                    }}
                    pageSize={pageSize}
                    onPageSizeChange={nextSize => {
                      setPageSize(nextSize);
                      setCurrentPage(1);
                    }}
                    currentPage={currentPage}
                    onPageChange={setCurrentPage}
                    onDownloadPreviewErrors={() =>
                      downloadErrorsCsv(
                        invalidEvaluatedRows.map(r =>
                          toImportReportErrorEntry(
                            r,
                            entityTab,
                            'preview',
                            'PREVIEW_VALIDATION_ERROR'
                          )
                        ),
                        'preview'
                      )
                    }
                    isAdmin={isAdmin}
                    backupBeforeImport={backupBeforeImport}
                    onBackupBeforeImportChange={setBackupBeforeImport}
                  />
                </>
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
                  {activeTab === 'products' && productImportMode !== 'insert_only'
                    ? productImportMode === 'update_prices_only'
                      ? `تأكيد تحديث الأسعار (${validEvaluatedRows.length})`
                      : `تأكيد التحديث والإضافة (${validEvaluatedRows.length})`
                    : 'تأكيد الاستيراد'}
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

          {postImportSkippedPreview && postImportSkippedPreview.entries.length > 0 && (
            <div
              data-testid="post-import-skipped-preview-banner"
              className="mt-6 border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap text-xs"
            >
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  تم استثناء{' '}
                  <span className="font-bold">{postImportSkippedPreview.entries.length}</span> صف
                  غير صالح من المعاينة قبل الرفع — يمكنك تنزيلها الآن لمراجعتها لاحقاً.
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  data-testid="download-post-import-skipped-csv-btn"
                  onClick={() =>
                    downloadErrorsCsv(
                      postImportSkippedPreview.entries,
                      'skipped-preview',
                      postImportSkippedPreview.entity
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  تنزيل الصفوف المستثناة (CSV)
                </button>
                <button
                  type="button"
                  onClick={() => setPostImportSkippedPreview(null)}
                  className="font-bold text-amber-700 dark:text-amber-300 hover:underline"
                >
                  إخفاء
                </button>
              </div>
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
                {importErrors.slice(0, MAX_DISPLAYED_IMPORT_ERRORS).map((errMsg, index) => (
                  <li key={index}>{errMsg}</li>
                ))}
              </ul>
              {importErrors.length > MAX_DISPLAYED_IMPORT_ERRORS && (
                <p
                  data-testid="import-errors-truncated-notice"
                  className="mt-2 text-xs font-bold text-rose-800 dark:text-rose-200"
                >
                  يتم عرض أول {MAX_DISPLAYED_IMPORT_ERRORS} خطأ فقط — استخدم زر «تنزيل تقرير الأخطاء
                  (CSV)» لمراجعة جميع الأخطاء ({importErrors.length}).
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
