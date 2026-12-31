import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Search,
  ShieldCheck,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEFAULT_CUSTOMER_CREDIT_LIMIT,
  DEFAULT_PRODUCT_MIN_STOCK,
  DEFAULT_SUPPLIER_CREDIT_LIMIT,
  formatImportUnitLabel,
  isFractionalImportUnit,
  normalizeDebtFloatZeroDust,
  parseAdditionalBarcodesList,
  sanitizeImportedPhone,
} from '../utils/importPreviewHelpers';
import { fromCents, toCents } from '../../../core/financial/money';
import { parseLocalizedNumber } from '../utils/importEvaluator';
import type {
  EvaluatedPreviewRow,
  ImportEntityType,
  PreviewDatasetStats,
  ProductImportMode,
} from '../utils/importEvaluator';

export type PreviewStatusFilter = 'all' | 'errors' | 'valid' | 'unchanged' | 'jumps';

export const PREVIEW_PAGE_SIZE_OPTIONS = [50, 100, 200] as const;

export interface PreviewRowInlineEditPatch {
  name: string;
  barcode?: string;
  additionalBarcodes?: string[];
  cost?: number;
  price?: number;
  stock?: number;
  warehouseStock?: number;
  unitType?: string;
  isScale?: boolean;
  phone?: string;
  company?: string;
  address?: string;
  debt?: number;
  creditLimit?: number;
  notes?: string;
}

interface InlineEditDraftState {
  name: string;
  barcode: string;
  additionalBarcodesText: string;
  cost: string;
  price: string;
  stock: string;
  warehouseStock: string;
  unitType: string;
  phone: string;
  company: string;
  address: string;
  debt: string;
  creditLimit: string;
  notes: string;
}

const INLINE_UNIT_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'piece', label: 'قطعة' },
  { value: 'carton', label: 'كرتون' },
  { value: 'kilo', label: 'كيلو (ميزان)' },
  { value: 'g', label: 'غرام (ميزان)' },
  { value: 'liter', label: 'لتر (ميزان)' },
  { value: 'meter', label: 'متر (ميزان)' },
];

export interface ImportPreviewSectionProps {
  activeTab: ImportEntityType;
  productImportMode?: ProductImportMode;
  updateBuyPrice?: boolean;
  onUpdateBuyPriceChange?: (nextVal: boolean) => void;
  evaluatedPreviewData: EvaluatedPreviewRow[];
  validEvaluatedRows: EvaluatedPreviewRow[];
  invalidEvaluatedRows: EvaluatedPreviewRow[];
  previewWarnings: {
    zeroCostPositiveStockCount: number;
    roundedPriceCount: number;
    smallPriceRoundTo5Count: number;
    defaultCreditCount: number;
  };
  datasetStats: PreviewDatasetStats;
  roundTo5: boolean;
  onRoundTo5Change: (nextVal: boolean) => void;
  mergeMultiBarcode: boolean;
  onMergeMultiBarcodeChange: (nextVal: boolean) => void;
  zeroNegativeStock: boolean;
  onZeroNegativeStockChange: (nextVal: boolean) => void;
  autoKiloForFractional: boolean;
  onAutoKiloForFractionalChange: (nextVal: boolean) => void;
  zeroSubDinarDebt?: boolean;
  onZeroSubDinarDebtChange?: (nextVal: boolean) => void;
  excludePlaceholderCustomers?: boolean;
  onExcludePlaceholderCustomersChange?: (nextVal: boolean) => void;
  onDownloadNegativeStockCsv: () => void;
  onUpdatePreviewRow: (targetRow: EvaluatedPreviewRow, patch: PreviewRowInlineEditPatch) => void;
  onGenerateBarcodeForRow: (targetRow: EvaluatedPreviewRow) => string;
  statusFilter: PreviewStatusFilter;
  onStatusFilterChange: (nextFilter: PreviewStatusFilter) => void;
  pageSize: number;
  onPageSizeChange: (nextSize: number) => void;
  currentPage: number;
  onPageChange: (nextPage: number) => void;
  onDownloadPreviewErrors: () => void;
  isAdmin: boolean;
  backupBeforeImport: boolean;
  onBackupBeforeImportChange: (checked: boolean) => void;
}

export default function ImportPreviewSection({
  activeTab,
  productImportMode = 'insert_only',
  updateBuyPrice = false,
  onUpdateBuyPriceChange,
  evaluatedPreviewData,
  validEvaluatedRows,
  invalidEvaluatedRows,
  previewWarnings,
  datasetStats,
  roundTo5,
  onRoundTo5Change,
  mergeMultiBarcode,
  onMergeMultiBarcodeChange,
  zeroNegativeStock,
  onZeroNegativeStockChange,
  autoKiloForFractional,
  onAutoKiloForFractionalChange,
  zeroSubDinarDebt = true,
  onZeroSubDinarDebtChange,
  excludePlaceholderCustomers = true,
  onExcludePlaceholderCustomersChange,
  onDownloadNegativeStockCsv,
  onUpdatePreviewRow,
  onGenerateBarcodeForRow,
  statusFilter,
  onStatusFilterChange,
  pageSize,
  onPageSizeChange,
  currentPage,
  onPageChange,
  onDownloadPreviewErrors,
  isAdmin,
  backupBeforeImport,
  onBackupBeforeImportChange,
}: ImportPreviewSectionProps) {
  const [editingRowNumber, setEditingRowNumber] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<InlineEditDraftState | null>(null);
  const [previewSearch, setPreviewSearch] = useState<string>('');

  const isPriceUpdateMode = activeTab === 'products' && productImportMode !== 'insert_only';

  const statusFilteredRows = useMemo(() => {
    if (statusFilter === 'errors') return invalidEvaluatedRows;
    if (statusFilter === 'valid') return validEvaluatedRows;
    if (statusFilter === 'unchanged') {
      return evaluatedPreviewData.filter(row => row.status === 'unchanged');
    }
    if (statusFilter === 'jumps') {
      return evaluatedPreviewData.filter(row => Boolean(row.isExtremePriceJump));
    }
    return evaluatedPreviewData;
  }, [evaluatedPreviewData, invalidEvaluatedRows, statusFilter, validEvaluatedRows]);

  const filteredRows = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    if (!q) return statusFilteredRows;
    return statusFilteredRows.filter(row => {
      if (row.name && row.name.toLowerCase().includes(q)) return true;
      if (row.barcode && row.barcode.toLowerCase().includes(q)) return true;
      if (row.phone && row.phone.toLowerCase().includes(q)) return true;
      if (row.company && row.company.toLowerCase().includes(q)) return true;
      if (row.category && row.category.toLowerCase().includes(q)) return true;
      if (row.additionalBarcodes?.some(b => b.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [previewSearch, statusFilteredRows]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pagedRows = useMemo(
    () => filteredRows.slice(startIdx, startIdx + pageSize),
    [filteredRows, pageSize, startIdx]
  );

  const startRowDisplay = filteredRows.length === 0 ? 0 : startIdx + 1;
  const endRowDisplay = Math.min(startIdx + pagedRows.length, filteredRows.length);
  const tableColSpan = activeTab === 'products' ? 11 : 8;

  const customerOpeningSummary = useMemo(() => {
    if (activeTab === 'products') {
      return { indebtedCount: 0, totalDebtDzd: 0 };
    }
    let indebtedCount = 0;
    let totalDebtCents = 0;
    for (const r of validEvaluatedRows) {
      if (r.debt !== undefined && Number.isFinite(r.debt) && r.debt > 0) {
        indebtedCount++;
        totalDebtCents += toCents(r.debt);
      }
    }
    return {
      indebtedCount,
      totalDebtDzd: fromCents(totalDebtCents),
    };
  }, [activeTab, validEvaluatedRows]);

  const beginEditRow = (row: EvaluatedPreviewRow) => {
    const resolvedUnit = row.unitType || (row.isScale ? 'kilo' : 'piece');
    setEditingRowNumber(row.row);
    setEditDraft({
      name: row.name ?? '',
      barcode: row.barcode ?? '',
      additionalBarcodesText: (row.additionalBarcodes ?? []).join(', '),
      cost: row.cost !== undefined ? String(row.cost) : '',
      price: Number.isFinite(row.price) ? String(row.price) : '',
      stock: row.stock !== undefined ? String(row.stock) : '',
      warehouseStock: row.warehouseStock !== undefined ? String(row.warehouseStock) : '',
      unitType: resolvedUnit,
      phone: row.phone ?? '',
      company: row.company ?? '',
      address: row.address ?? '',
      debt: row.debt !== undefined && Number.isFinite(row.debt) ? String(row.debt) : '',
      creditLimit:
        row.creditLimit !== undefined && Number.isFinite(row.creditLimit)
          ? String(row.creditLimit)
          : '',
      notes: row.notes ?? '',
    });
  };

  const cancelEditRow = () => {
    setEditingRowNumber(null);
    setEditDraft(null);
  };

  const commitEditRow = (row: EvaluatedPreviewRow) => {
    if (!editDraft) return;
    if (activeTab !== 'products') {
      const cleanPhone = sanitizeImportedPhone(editDraft.phone);
      const parsedDebt =
        editDraft.debt.trim() === ''
          ? undefined
          : normalizeDebtFloatZeroDust(parseLocalizedNumber(editDraft.debt));
      const parsedCreditLimit =
        editDraft.creditLimit.trim() === ''
          ? undefined
          : parseLocalizedNumber(editDraft.creditLimit);

      onUpdatePreviewRow(row, {
        name: editDraft.name.trim(),
        phone: cleanPhone,
        ...(activeTab === 'suppliers' ? { company: editDraft.company.trim() } : {}),
        address: editDraft.address.trim(),
        ...(parsedDebt !== undefined ? { debt: parsedDebt } : {}),
        ...(parsedCreditLimit !== undefined ? { creditLimit: parsedCreditLimit } : {}),
        ...(activeTab === 'suppliers' ? { notes: editDraft.notes.trim() } : {}),
      });
      cancelEditRow();
      return;
    }

    const cleanBarcode = editDraft.barcode.trim();
    const parsedPrice = parseLocalizedNumber(editDraft.price);
    const parsedCost =
      editDraft.cost.trim() === '' ? undefined : parseLocalizedNumber(editDraft.cost);
    const parsedStock =
      editDraft.stock.trim() === '' ? undefined : parseLocalizedNumber(editDraft.stock);
    const parsedWarehouseStock =
      editDraft.warehouseStock.trim() === ''
        ? undefined
        : parseLocalizedNumber(editDraft.warehouseStock);
    const nextUnit = editDraft.unitType || 'piece';

    onUpdatePreviewRow(row, {
      name: editDraft.name.trim(),
      barcode: cleanBarcode,
      additionalBarcodes: parseAdditionalBarcodesList(
        editDraft.additionalBarcodesText,
        cleanBarcode
      ),
      ...(parsedCost !== undefined ? { cost: parsedCost } : {}),
      price: Number.isFinite(parsedPrice) ? parsedPrice : 0,
      ...(parsedStock !== undefined ? { stock: parsedStock } : {}),
      ...(parsedWarehouseStock !== undefined ? { warehouseStock: parsedWarehouseStock } : {}),
      unitType: nextUnit,
      isScale: isFractionalImportUnit(nextUnit, false),
    });
    cancelEditRow();
  };

  return (
    <div className="space-y-4">
      {activeTab === 'products' && isPriceUpdateMode && (
        <div
          data-testid="price-update-summary-cards"
          className="space-y-2.5 p-3.5 bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl"
        >
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <label className="flex items-center gap-2 cursor-pointer select-none text-xs">
              <input
                id="updateBuyPriceCheckbox"
                data-testid="update-buy-price-checkbox"
                type="checkbox"
                checked={updateBuyPrice}
                onChange={e => onUpdateBuyPriceChange?.(e.target.checked)}
                className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-slate-300 dark:border-slate-600"
              />
              <span className="font-bold text-slate-800 dark:text-slate-100">
                تحديث سعر الشراء / التكلفة أيضاً (متقدم — معطّل افتراضياً لحماية WAC)
              </span>
            </label>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              كميات المخزون والدفعات محمية ولن تُمس للمنتجات الموجودة
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                ستُحدَّث أسعارها
              </span>
              <span className="font-black text-emerald-700 dark:text-emerald-300 text-sm">
                {datasetStats.willUpdatePriceCount}
              </span>
            </div>
            <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                بدون تغيير (تُتخطى)
              </span>
              <span className="font-black text-slate-700 dark:text-slate-200 text-sm">
                {datasetStats.unchangedPriceCount}
              </span>
            </div>
            <div className="rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 px-3 py-2">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                {productImportMode === 'upsert_prices_and_new'
                  ? 'أصناف جديدة ستُضاف'
                  : 'باركود غير موجود'}
              </span>
              <span className="font-black text-sky-700 dark:text-sky-300 text-sm">
                {productImportMode === 'upsert_prices_and_new'
                  ? datasetStats.newUpsertProductCount
                  : datasetStats.notFoundBarcodeCount}
              </span>
            </div>
            <div className="rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 px-3 py-2">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                قفزات سعرية (&gt; ±50%)
              </span>
              <span className="font-black text-amber-700 dark:text-amber-300 text-sm">
                {datasetStats.extremePriceJumpCount}
              </span>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'products' && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5 p-3.5 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-800 rounded-xl">
            <input
              id="roundTo5Checkbox"
              type="checkbox"
              checked={roundTo5}
              onChange={e => onRoundTo5Change(e.target.checked)}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600"
            />
            <label
              htmlFor="roundTo5Checkbox"
              className="text-xs font-bold text-indigo-900 dark:text-indigo-200 cursor-pointer select-none"
            >
              تقريب أسعار البيع تلقائياً إلى أقرب 5 د.ج (لتفادي الكسور النقدية وتسهيل الصرف في نقاط
              البيع)
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 p-3.5 bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                id="mergeMultiBarcodeCheckbox"
                data-testid="merge-multi-barcode-checkbox"
                type="checkbox"
                checked={mergeMultiBarcode}
                onChange={e => onMergeMultiBarcodeChange(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600 shrink-0"
              />
              <div className="text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100 block">
                  دمج المنتجات المتطابقة كباركودات إضافية
                </span>
                {mergeMultiBarcode && datasetStats.mergedGroupCount > 0 ? (
                  <span
                    data-testid="multi-barcode-merged-summary"
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                  >
                    تم دمج {datasetStats.mergedGroupCount} مجموعة (+
                    {datasetStats.mergedExtraBarcodeCount} باركود إضافي
                    {datasetStats.literalDuplicateRemovedCount > 0
                      ? `، وإزالة ${datasetStats.literalDuplicateRemovedCount} تكرار حرفي`
                      : ''}
                    )
                  </span>
                ) : datasetStats.potentialMultiBarcodeGroups > 0 ? (
                  <span
                    data-testid="multi-barcode-detected-hint"
                    className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
                  >
                    رُصدت {datasetStats.potentialMultiBarcodeGroups} مجموعات متطابقة السعر والكمية
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    دمج الصفوف متطابقة الاسم والسعر والمخزون في منتج واحد بعدة باركودات
                  </span>
                )}
              </div>
            </label>

            <div className="flex items-start justify-between gap-2">
              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  id="zeroNegativeStockCheckbox"
                  data-testid="zero-negative-stock-checkbox"
                  type="checkbox"
                  checked={zeroNegativeStock}
                  onChange={e => onZeroNegativeStockChange(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-slate-300 dark:border-slate-600 shrink-0"
                />
                <div className="text-xs">
                  <span className="font-bold text-slate-800 dark:text-slate-100 block">
                    تصفير الكميات السالبة إلى 0
                  </span>
                  {datasetStats.negativeStockRowCount > 0 ? (
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      {datasetStats.negativeStockRowCount} صف بكمية سالبة
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      تحويل المخزون السالب اختيارياً إلى 0 مع حفظ أثر المراجعة
                    </span>
                  )}
                </div>
              </label>
              {datasetStats.negativeStockRowCount > 0 && (
                <button
                  type="button"
                  data-testid="download-negative-stock-csv-btn"
                  onClick={onDownloadNegativeStockCsv}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 shrink-0"
                >
                  <Download className="w-3 h-3" />
                  تقرير السالب
                </button>
              )}
            </div>

            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                id="autoKiloForFractionalCheckbox"
                data-testid="auto-kilo-fractional-checkbox"
                type="checkbox"
                checked={autoKiloForFractional}
                onChange={e => onAutoKiloForFractionalChange(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-sky-600 focus:ring-sky-500 border-slate-300 dark:border-slate-600 shrink-0"
              />
              <div className="text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100 block">
                  اعتماد وحدة الميزان (كيلو) للكميات العشرية
                </span>
                {datasetStats.fractionalNonScaleRowCount > 0 ? (
                  <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                    {datasetStats.fractionalNonScaleRowCount} صف بكمية عشرية
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    تحويل الأصناف ذات الكميات العشرية تلقائياً إلى وحدة kilo
                  </span>
                )}
              </div>
            </label>
          </div>
        </div>
      )}

      {activeTab === 'customers' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 p-3.5 bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl">
          <label className="flex items-start gap-2 cursor-pointer select-none">
            <input
              id="zeroSubDinarDebtCheckbox"
              data-testid="zero-subdinar-debt-checkbox"
              type="checkbox"
              checked={zeroSubDinarDebt}
              onChange={e => onZeroSubDinarDebtChange?.(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600 shrink-0"
            />
            <div className="text-xs">
              <span className="font-bold text-slate-800 dark:text-slate-100 block">
                تصفير بقايا السنتيمات الأقل من 1 د.ج
              </span>
              {datasetStats.subDinarDebtRowCount > 0 ? (
                <span
                  data-testid="subdinar-debt-detected-hint"
                  className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
                >
                  {datasetStats.subDinarDebtRowCount} صف ببقايا سنتيمات (&lt; 1 د.ج مثل 0.01)
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  تجاهل كسور التقريب الضئيلة (مثل 0.01 د.ج و -0.00 د.ج)
                </span>
              )}
            </div>
          </label>

          <label className="flex items-start gap-2 cursor-pointer select-none">
            <input
              id="excludePlaceholderCustomersCheckbox"
              data-testid="exclude-placeholder-customers-checkbox"
              type="checkbox"
              checked={excludePlaceholderCustomers}
              onChange={e => onExcludePlaceholderCustomersChange?.(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 dark:border-slate-600 shrink-0"
            />
            <div className="text-xs">
              <span className="font-bold text-slate-800 dark:text-slate-100 block">
                استثناء زبون الطاولة الافتراضي (VENTE COMPTOIR)
              </span>
              {datasetStats.placeholderCustomerRowCount > 0 ? (
                <span
                  data-testid="placeholder-customers-detected-hint"
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  {excludePlaceholderCustomers
                    ? `تم استثناء ${datasetStats.placeholderCustomerRowCount} حساب افتراضي`
                    : `يوجد ${datasetStats.placeholderCustomerRowCount} حساب افتراضي مضمّن`}
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  منع استيراد حسابات الطاولة العامة المكررة من البرامج القديمة
                </span>
              )}
            </div>
          </label>

          <div
            data-testid="customers-opening-debt-summary"
            className="flex flex-col justify-center rounded-lg border border-indigo-200/80 dark:border-indigo-800/70 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          >
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
              إجمالي الديون الافتتاحية الصالحة:
            </span>
            <span className="font-black text-indigo-700 dark:text-indigo-300 font-mono">
              {customerOpeningSummary.totalDebtDzd.toLocaleString('en-US')} د.ج (
              {customerOpeningSummary.indebtedCount} زبون مدين)
            </span>
          </div>
        </div>
      )}

      {activeTab === 'suppliers' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 p-3.5 bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                id="zeroSubDinarDebtCheckbox"
                data-testid="zero-subdinar-debt-checkbox"
                type="checkbox"
                checked={zeroSubDinarDebt}
                onChange={e => onZeroSubDinarDebtChange?.(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600 shrink-0"
              />
              <div className="text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100 block">
                  تصفير بقايا السنتيمات الأقل من 1 د.ج
                </span>
                {datasetStats.subDinarDebtRowCount > 0 ? (
                  <span
                    data-testid="subdinar-debt-detected-hint"
                    className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
                  >
                    {datasetStats.subDinarDebtRowCount} صف ببقايا سنتيمات (&lt; 1 د.ج مثل 0.02)
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    تجاهل كسور التقريب الضئيلة (مثل 0.02 د.ج و -0.00 د.ج)
                  </span>
                )}
              </div>
            </label>

            <div className="flex flex-col justify-center rounded-lg border border-rose-200/80 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2 text-xs">
              <span className="text-[11px] text-rose-700 dark:text-rose-300 font-bold">
                سياسة الأرصدة السالبة للموردين:
              </span>
              {datasetStats.negativeDebtRowCount > 0 ? (
                <span
                  data-testid="negative-supplier-debt-warning"
                  className="font-black text-rose-800 dark:text-rose-200"
                >
                  تم رفض {datasetStats.negativeDebtRowCount} مورد برصيد سالب (يُقبل 0 أو موجب فقط)
                </span>
              ) : (
                <span className="text-[11px] text-rose-700/90 dark:text-rose-300/90">
                  مرفوضة — يُقبل فقط الرصيد الصفري أو الموجب
                </span>
              )}
            </div>

            <div
              data-testid="suppliers-opening-debt-summary"
              className="flex flex-col justify-center rounded-lg border border-indigo-200/80 dark:border-indigo-800/70 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            >
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                إجمالي الديون الافتتاحية الصالحة للموردين:
              </span>
              <span className="font-black text-indigo-700 dark:text-indigo-300 font-mono">
                {customerOpeningSummary.totalDebtDzd.toLocaleString('en-US')} د.ج (
                {customerOpeningSummary.indebtedCount} مورد دائن)
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
        <div className="bg-slate-50 dark:bg-slate-800 px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center gap-2 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
              معاينة البيانات (Dry-Run)
            </h3>
            <div className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-slate-900/70 p-0.5 text-xs">
              <button
                type="button"
                data-testid="preview-filter-all-btn"
                onClick={() => onStatusFilterChange('all')}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  statusFilter === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                الكل ({evaluatedPreviewData.length})
              </button>
              <button
                type="button"
                data-testid="preview-filter-errors-btn"
                onClick={() => onStatusFilterChange('errors')}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  statusFilter === 'errors'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : invalidEvaluatedRows.length > 0
                      ? 'text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 dark:hover:bg-rose-950/40'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                أخطاء فقط ({invalidEvaluatedRows.length})
              </button>
              <button
                type="button"
                data-testid="preview-filter-valid-btn"
                onClick={() => onStatusFilterChange('valid')}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  statusFilter === 'valid'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                صالح فقط ({validEvaluatedRows.length})
              </button>
              {isPriceUpdateMode && (
                <>
                  <button
                    type="button"
                    data-testid="preview-filter-unchanged-btn"
                    onClick={() => onStatusFilterChange('unchanged')}
                    className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                      statusFilter === 'unchanged'
                        ? 'bg-slate-700 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    مطابق ({datasetStats.unchangedPriceCount})
                  </button>
                  <button
                    type="button"
                    data-testid="preview-filter-jumps-btn"
                    onClick={() => onStatusFilterChange('jumps')}
                    className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                      statusFilter === 'jumps'
                        ? 'bg-amber-600 text-white shadow-sm'
                        : datasetStats.extremePriceJumpCount > 0
                          ? 'text-amber-700 dark:text-amber-300 hover:bg-amber-100/70'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    قفزة &gt;50% ({datasetStats.extremePriceJumpCount})
                  </button>
                </>
              )}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                data-testid="preview-search-input"
                value={previewSearch}
                onChange={e => {
                  setPreviewSearch(e.target.value);
                  onPageChange(1);
                }}
                placeholder="بحث بالاسم أو الباركود أو الهاتف..."
                className="w-52 sm:w-64 pr-8 pl-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            {invalidEvaluatedRows.length > 0 && (
              <button
                type="button"
                data-testid="download-preview-errors-csv-btn"
                onClick={onDownloadPreviewErrors}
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
                ) : activeTab === 'suppliers' ? (
                  <>
                    <th className="px-4 py-3">الشركة / العنوان</th>
                    <th className="px-4 py-3">الدين الافتتاحي</th>
                    <th className="px-4 py-3">سقف الائتمان</th>
                  </>
                ) : (
                  <>
                    <th className="px-4 py-3">العنوان</th>
                    <th className="px-4 py-3">الدين الافتتاحي</th>
                    <th className="px-4 py-3">سقف الائتمان</th>
                  </>
                )}
                <th className="px-4 py-3">الحالة</th>
                <th className="px-4 py-3">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {pagedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={tableColSpan}
                    className="px-4 py-8 text-center text-xs font-bold text-slate-500 dark:text-slate-400"
                  >
                    {evaluatedPreviewData.length === 0
                      ? 'الصفحة المحددة لا تحتوي على صفوف بيانات.'
                      : 'لا توجد صفوف مطابقة للتصفية الحالية.'}
                  </td>
                </tr>
              ) : (
                pagedRows.map((row, idx) => {
                  const isEditingThisRow = editingRowNumber === row.row;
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
                      key={`${row.row}-${startIdx + idx}`}
                      className={
                        row.status === 'error'
                          ? 'bg-red-50 dark:bg-red-950/30'
                          : 'bg-white dark:bg-slate-900'
                      }
                    >
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{row.row}</td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                        {isEditingThisRow && editDraft ? (
                          <input
                            type="text"
                            aria-label="تعديل اسم المنتج"
                            data-testid={`inline-edit-name-${row.row}`}
                            value={editDraft.name}
                            onChange={e =>
                              setEditDraft(prev =>
                                prev ? { ...prev, name: e.target.value } : prev
                              )
                            }
                            className="w-full min-w-[140px] px-2 py-1 text-xs rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                          />
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{row.name || '-'}</span>
                            {activeTab === 'products' &&
                              isFractionalImportUnit(row.unitType, row.isScale) && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                                  ميزان
                                </span>
                              )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300" dir="ltr">
                        {isEditingThisRow && editDraft && activeTab === 'products' ? (
                          <div className="space-y-1.5 min-w-[170px]">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                aria-label="تعديل الباركود"
                                data-testid={`inline-edit-barcode-${row.row}`}
                                value={editDraft.barcode}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, barcode: e.target.value } : prev
                                  )
                                }
                                className="w-full px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                              <button
                                type="button"
                                data-testid={`inline-generate-barcode-btn-${row.row}`}
                                onClick={() => {
                                  const gen = onGenerateBarcodeForRow(row);
                                  setEditDraft(prev => (prev ? { ...prev, barcode: gen } : prev));
                                }}
                                title="توليد باركود داخلي"
                                className="p-1 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-200 shrink-0"
                              >
                                <Wand2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <input
                              type="text"
                              aria-label="تعديل الباركودات الإضافية"
                              data-testid={`inline-edit-additional-barcodes-${row.row}`}
                              placeholder="باركودات إضافية (,)"
                              value={editDraft.additionalBarcodesText}
                              onChange={e =>
                                setEditDraft(prev =>
                                  prev ? { ...prev, additionalBarcodesText: e.target.value } : prev
                                )
                              }
                              className="w-full px-2 py-1 text-[11px] font-mono rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        ) : isEditingThisRow && editDraft && activeTab !== 'products' ? (
                          <input
                            type="text"
                            aria-label="تعديل رقم الهاتف"
                            data-testid={`inline-edit-phone-${row.row}`}
                            value={editDraft.phone}
                            onChange={e =>
                              setEditDraft(prev =>
                                prev ? { ...prev, phone: e.target.value } : prev
                              )
                            }
                            className="w-full min-w-[120px] px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                          />
                        ) : activeTab === 'products' ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{row.barcode || '-'}</span>
                              {!row.barcode && (
                                <button
                                  type="button"
                                  data-testid={`generate-barcode-btn-${row.row}`}
                                  onClick={() => onGenerateBarcodeForRow(row)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold"
                                  dir="rtl"
                                >
                                  <Wand2 className="w-3 h-3" />
                                  توليد باركود
                                </button>
                              )}
                            </div>
                            {row.additionalBarcodes && row.additionalBarcodes.length > 0 && (
                              <span
                                data-testid={`additional-barcodes-badge-${row.row}`}
                                title={row.additionalBarcodes.join(', ')}
                                className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300"
                                dir="rtl"
                              >
                                +{row.additionalBarcodes.length} باركود إضافي
                              </span>
                            )}
                          </div>
                        ) : (
                          row.phone || '-'
                        )}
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
                            {isEditingThisRow && editDraft ? (
                              <input
                                type="number"
                                step="any"
                                aria-label="تعديل التكلفة"
                                data-testid={`inline-edit-cost-${row.row}`}
                                value={editDraft.cost}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, cost: e.target.value } : prev
                                  )
                                }
                                className="w-20 px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            ) : (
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
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                            {isEditingThisRow && editDraft ? (
                              <input
                                type="number"
                                step="any"
                                aria-label="تعديل سعر البيع"
                                data-testid={`inline-edit-price-${row.row}`}
                                value={editDraft.price}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, price: e.target.value } : prev
                                  )
                                }
                                className="w-20 px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            ) : (
                              <div className="flex flex-col gap-0.5">
                                {isPriceUpdateMode && row.previousPrice !== undefined ? (
                                  <>
                                    <span className="font-bold whitespace-nowrap" dir="ltr">
                                      <span className="text-slate-500 dark:text-slate-400 font-normal">
                                        {row.previousPrice}
                                      </span>{' '}
                                      →{' '}
                                      <span className="text-indigo-700 dark:text-indigo-300">
                                        {row.effectivePrice} د.ج
                                      </span>
                                    </span>
                                    {row.priceDeltaDzd !== undefined && row.priceDeltaDzd !== 0 && (
                                      <span
                                        data-testid={`price-diff-badge-${row.row}`}
                                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded w-fit ${
                                          row.isExtremePriceJump
                                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                            : row.priceDeltaDzd > 0
                                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                              : 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                                        }`}
                                        dir="ltr"
                                      >
                                        {row.priceDeltaDzd > 0 ? '+' : ''}
                                        {row.priceDeltaDzd} د.ج
                                        {row.priceDeltaPercent !== undefined
                                          ? ` (${row.priceDeltaPercent > 0 ? '+' : ''}${row.priceDeltaPercent}%)`
                                          : ''}
                                        {row.isExtremePriceJump ? ' ⚠' : ''}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="font-bold">
                                    {row.effectivePrice > 0
                                      ? `${row.effectivePrice} د.ج`
                                      : `${row.price} د.ج`}
                                  </span>
                                )}
                                {isRoundedUp && (
                                  <span className="text-[11px] text-indigo-600 dark:text-indigo-400">
                                    خام: <span className="line-through">{row.price} د.ج</span>
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                            {isEditingThisRow && editDraft ? (
                              <input
                                type="number"
                                step="any"
                                aria-label="تعديل مخزون المحل"
                                data-testid={`inline-edit-stock-${row.row}`}
                                value={editDraft.stock}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, stock: e.target.value } : prev
                                  )
                                }
                                className="w-20 px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            ) : (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{effectiveShopStock}</span>
                                {row.stock === undefined && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                    افتراضي
                                  </span>
                                )}
                                {row.negativeStockZeroed && row.originalStock !== undefined && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                    الأصل: {row.originalStock}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                            {isEditingThisRow && editDraft ? (
                              <input
                                type="number"
                                step="any"
                                aria-label="تعديل مخزون المستودع"
                                data-testid={`inline-edit-warehouse-${row.row}`}
                                value={editDraft.warehouseStock}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, warehouseStock: e.target.value } : prev
                                  )
                                }
                                className="w-20 px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            ) : (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>{effectiveWarehouseStock}</span>
                                {row.warehouseStock === undefined && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                    افتراضي
                                  </span>
                                )}
                                {row.negativeStockZeroed &&
                                  row.originalWarehouseStock !== undefined && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                      الأصل: {row.originalWarehouseStock}
                                    </span>
                                  )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {isEditingThisRow && editDraft ? (
                              <select
                                aria-label="تعديل الوحدة"
                                data-testid={`inline-edit-unit-${row.row}`}
                                value={editDraft.unitType}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, unitType: e.target.value } : prev
                                  )
                                }
                                className="px-2 py-1 text-xs rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              >
                                {INLINE_UNIT_OPTIONS.map(opt => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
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
                                {row.fractionalUnitAutoDetected && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                                    تلقائي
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
                            )}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {isEditingThisRow && editDraft ? (
                              <div className="space-y-1 min-w-[140px]">
                                {activeTab === 'suppliers' && (
                                  <input
                                    type="text"
                                    aria-label="تعديل الشركة"
                                    placeholder="الشركة"
                                    data-testid={`inline-edit-company-${row.row}`}
                                    value={editDraft.company}
                                    onChange={e =>
                                      setEditDraft(prev =>
                                        prev ? { ...prev, company: e.target.value } : prev
                                      )
                                    }
                                    className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                  />
                                )}
                                <input
                                  type="text"
                                  aria-label="تعديل العنوان"
                                  data-testid={`inline-edit-address-${row.row}`}
                                  value={editDraft.address}
                                  onChange={e =>
                                    setEditDraft(prev =>
                                      prev ? { ...prev, address: e.target.value } : prev
                                    )
                                  }
                                  className="w-full px-2 py-1 text-xs rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                                {activeTab === 'suppliers' && (
                                  <input
                                    type="text"
                                    aria-label="تعديل الملاحظات / كود المورد"
                                    placeholder="كود المورد / ملاحظات"
                                    data-testid={`inline-edit-notes-${row.row}`}
                                    value={editDraft.notes}
                                    onChange={e =>
                                      setEditDraft(prev =>
                                        prev ? { ...prev, notes: e.target.value } : prev
                                      )
                                    }
                                    className="w-full px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                  />
                                )}
                              </div>
                            ) : activeTab === 'suppliers' ? (
                              <div className="space-y-0.5">
                                <span>
                                  {[row.company, row.address].filter(Boolean).join(' · ') || '-'}
                                </span>
                                {row.notes && (
                                  <span className="block text-[10px] font-mono text-slate-400">
                                    كود/ملاحظة: {row.notes}
                                  </span>
                                )}
                              </div>
                            ) : (
                              row.address || '-'
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-mono">
                            {isEditingThisRow && editDraft ? (
                              <input
                                type="number"
                                step="any"
                                aria-label="تعديل الدين الافتتاحي"
                                data-testid={`inline-edit-debt-${row.row}`}
                                value={editDraft.debt}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, debt: e.target.value } : prev
                                  )
                                }
                                className="w-24 px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            ) : (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>
                                  {row.debt !== undefined && Number.isFinite(row.debt)
                                    ? `${row.debt} د.ج`
                                    : row.debt !== undefined
                                      ? 'غير صالح'
                                      : '0 د.ج'}
                                </span>
                                {row.debt === undefined && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                    افتراضي
                                  </span>
                                )}
                                {row.subDinarDebtZeroed && row.originalDebt !== undefined && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300">
                                    الأصل: {row.originalDebt}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-mono">
                            {isEditingThisRow && editDraft ? (
                              <input
                                type="number"
                                step="any"
                                aria-label="تعديل سقف الائتمان"
                                data-testid={`inline-edit-credit-limit-${row.row}`}
                                value={editDraft.creditLimit}
                                onChange={e =>
                                  setEditDraft(prev =>
                                    prev ? { ...prev, creditLimit: e.target.value } : prev
                                  )
                                }
                                className="w-24 px-2 py-1 text-xs font-mono rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                              />
                            ) : (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span>
                                  {row.creditLimit !== undefined && Number.isFinite(row.creditLimit)
                                    ? `${row.creditLimit} د.ج`
                                    : row.creditLimit !== undefined
                                      ? 'غير صالح'
                                      : `${activeTab === 'suppliers' ? DEFAULT_SUPPLIER_CREDIT_LIMIT : DEFAULT_CUSTOMER_CREDIT_LIMIT} د.ج`}
                                </span>
                                {row.creditLimit === undefined && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                    افتراضي
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                        </>
                      )}
                      <td className="px-4 py-3">
                        {row.status === 'error' ? (
                          <div className="flex items-center gap-1.5 text-red-600 dark:text-red-400 text-xs font-bold">
                            <AlertCircle className="w-4 h-4" />
                            {row.error}
                          </div>
                        ) : row.status === 'unchanged' ? (
                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 text-xs font-bold">
                            <Check className="w-4 h-4" />
                            سعر مطابق (يُتخطى)
                          </div>
                        ) : row.priceUpdateAction === 'will_update' ? (
                          <div className="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 text-xs font-bold">
                            <CheckCircle2 className="w-4 h-4" />
                            سيتم التحديث
                          </div>
                        ) : row.priceUpdateAction === 'new_product' ? (
                          <div className="flex items-center gap-1.5 text-sky-700 dark:text-sky-300 text-xs font-bold">
                            <CheckCircle2 className="w-4 h-4" />
                            جديد (سيُضاف)
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                            <CheckCircle2 className="w-4 h-4" />
                            صالح
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isEditingThisRow ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`save-preview-row-btn-${row.row}`}
                              onClick={() => commitEditRow(row)}
                              title="حفظ التعديل"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                            >
                              <Check className="w-3 h-3" />
                              حفظ
                            </button>
                            <button
                              type="button"
                              data-testid={`cancel-preview-row-btn-${row.row}`}
                              onClick={cancelEditRow}
                              title="إلغاء التعديل"
                              className="p-1 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-testid={`edit-preview-row-btn-${row.row}`}
                            onClick={() => beginEditRow(row)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold"
                          >
                            <Pencil className="w-3 h-3" />
                            تعديل
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {evaluatedPreviewData.length > 0 && (
          <div
            data-testid="preview-pagination"
            className="bg-slate-50 dark:bg-slate-800 px-4 py-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 flex-wrap text-xs"
          >
            <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300 font-medium">
              <span>
                عرض {startRowDisplay} - {endRowDisplay} من أصل {filteredRows.length} صف
              </span>
              <label className="inline-flex items-center gap-1.5">
                <span>حجم الصفحة:</span>
                <select
                  data-testid="preview-page-size-select"
                  value={pageSize}
                  onChange={e => onPageSizeChange(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  {PREVIEW_PAGE_SIZE_OPTIONS.map(opt => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="preview-prev-page-btn"
                disabled={safePage <= 1}
                onClick={() => onPageChange(safePage - 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                السابق
              </button>
              <span className="font-bold text-slate-700 dark:text-slate-200 px-2">
                صفحة {safePage} من {totalPages}
              </span>
              <button
                type="button"
                data-testid="preview-next-page-btn"
                disabled={safePage >= totalPages}
                onClick={() => onPageChange(safePage + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                التالي
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {(previewWarnings.zeroCostPositiveStockCount > 0 ||
        previewWarnings.roundedPriceCount > 0 ||
        previewWarnings.smallPriceRoundTo5Count > 0 ||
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
                تنبيه قبل التأكيد: {previewWarnings.zeroCostPositiveStockCount} منتجات بمخزون موجب
                وتكلفة 0 د.ج (افتراضي) — تأكد من إدخال التكلفة لتجنب تضخم هامش الربح.
              </span>
            </div>
          )}
          {previewWarnings.smallPriceRoundTo5Count > 0 && (
            <div
              data-testid="small-price-roundto5-warning"
              className="flex items-center gap-2 font-bold text-rose-800 dark:text-rose-300"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>
                تنبيه تسعير (&lt; 5 د.ج): يوجد {previewWarnings.smallPriceRoundTo5Count} منتجات بسعر
                خام أقل من 5 د.ج ستُقرّب إلى 5 د.ج عند تفعيل تقريب الأسعار.
              </span>
            </div>
          )}
          {previewWarnings.roundedPriceCount > 0 && (
            <p>
              • سيتم تقريب سعر البيع إلى أقرب 5 د.ج لعدد {previewWarnings.roundedPriceCount} منتجات
              كما هو معروض في عمود «سعر البيع».
            </p>
          )}
          {previewWarnings.defaultCreditCount > 0 && (
            <p>
              • سيتم اعتماد سقف الائتمان الافتراضي (
              {activeTab === 'suppliers'
                ? DEFAULT_SUPPLIER_CREDIT_LIMIT
                : DEFAULT_CUSTOMER_CREDIT_LIMIT}{' '}
              د.ج) لعدد {previewWarnings.defaultCreditCount}{' '}
              {activeTab === 'suppliers' ? 'موردين' : 'زبائن'} لغيابه في الملف.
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
            onChange={e => onBackupBeforeImportChange(e.target.checked)}
            className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 dark:border-slate-600"
          />
          <label
            htmlFor="backupBeforeImportCheckbox"
            className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-200 cursor-pointer select-none"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              إنشاء نسخة احتياطية ذرية لقاعدة البيانات قبل بدء الاستيراد (حماية استباقية للتراجع
              الآمن)
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
